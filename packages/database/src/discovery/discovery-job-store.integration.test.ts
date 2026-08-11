import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDiscoveryRunDefinition, createRawDiscoveryEvidence } from '@aivoya/buyer-qualification'

import type { DatabaseClient } from '../client.js'
import { EventStore } from '../events/event-store.js'
import { JobStore } from '../jobs/job-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { DiscoveryJobStore } from './discovery-job-store.js'
import { DiscoveryStore } from './discovery-store.js'

const outboxConfig = { batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 }

describe('DiscoveryJobStore PostgreSQL persistence', () => {
  let admin: DatabaseClient
  let context: TenantTransactionContext
  let runId: string
  const discovery = new DiscoveryStore()
  const jobs = new DiscoveryJobStore(new JobStore(new OutboxStore(outboxConfig), new EventStore()))

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    const actor = await admin.user.create({ data: {
      emailNormalized: `discovery-job-${randomUUID()}@aivoya.local`, displayName: 'Discovery job author',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `discovery-job-${randomUUID()}`, name: 'Discovery jobs', createdById: actor.id,
    } })
    context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
    const artifact = discoveryArtifact(context.tenantId)
    runId = artifact.run.id
    await withTenantTransaction(context, (tx) => discovery.persist(tx, context, artifact))
  })

  afterAll(async () => admin.$disconnect())

  it('creates one durable discovery job, outbox event, and accepted event under concurrent duplicate submission', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => {
      const request = { ...context, requestId: randomUUID() }
      return withTenantTransaction(request, (tx) => jobs.createDiscoveryJob(tx, {
        ...request, jobId: randomUUID(), discoveryRunId: runId, correlationId: randomUUID(), maxAttempts: 5,
      }))
    }))
    const jobId = results[0]!.job.id

    expect(new Set(results.map(({ job }) => job.id))).toEqual(new Set([jobId]))
    expect(results.filter(({ created }) => created)).toHaveLength(1)
    await expect(Promise.all([
      admin.backgroundJob.count({ where: { tenantId: context.tenantId, type: 'buyer.discovery.v1' } }),
      admin.outboxEvent.count({ where: { tenantId: context.tenantId, backgroundJobId: jobId } }),
      admin.systemEvent.count({ where: { tenantId: context.tenantId, aggregateId: jobId } }),
    ])).resolves.toEqual([1, 1, 1])
    await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: jobId } })).resolves.toMatchObject({
      type: 'buyer.discovery.v1', input: { discoveryRunId: runId }, businessKey: `buyer-discovery:${runId}`,
    })
  })

  it('rejects a discovery run belonging to another tenant', async () => {
    const other = await admin.tenant.create({ data: {
      slug: `discovery-job-other-${randomUUID()}`, name: 'Other discovery jobs', createdById: context.actorId,
    } })
    const outsider: TenantTransactionContext = { tenantId: other.id, actorId: context.actorId, requestId: randomUUID() }
    await expect(withTenantTransaction(outsider, (tx) => jobs.createDiscoveryJob(tx, {
      ...outsider, jobId: randomUUID(), discoveryRunId: runId, correlationId: randomUUID(), maxAttempts: 5,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_RUN_NOT_FOUND' })
  })
})

function discoveryArtifact(tenantId: string) {
  const evidence = createRawDiscoveryEvidence({
    tenantId, providerId: 'outscraper', providerRecordId: 'listing', payload: { name: 'Aivoya Buyer' },
    retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
      tenantId, referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'listing',
      claim: 'Aivoya Buyer listing', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.8,
    },
  })
  const run = createDiscoveryRunDefinition({ evidence: [evidence], draft: {
    tenantId, productQualificationProfileVersion: 'profile/1', productQualificationProfileFingerprint: 'a'.repeat(64),
    searchStrategyVersion: 'buyer-search/1', searchStrategyFingerprint: 'b'.repeat(64),
    startedAt: '2026-08-10T00:00:00.000Z', warnings: [],
    providerRequests: [{ tenantId, providerId: 'outscraper', providerRequestId: 'request', requestFingerprint: 'c'.repeat(64), requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [{ tenantId, rawEvidenceId: evidence.id }] }],
  } })
  return { evidence: [evidence], run, candidates: [] }
}
