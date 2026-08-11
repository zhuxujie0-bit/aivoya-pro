import { randomUUID } from 'node:crypto'

import type { BuyerDiscoveryRequestPayload } from '@aivoya/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { EventStore } from '../events/event-store.js'
import { JobStore } from '../jobs/job-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { DiscoveryJobStore } from './discovery-job-store.js'
import { DiscoveryRequestStore } from './discovery-request-store.js'

const outboxConfig = { batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 }

describe('DiscoveryJobStore PostgreSQL persistence', () => {
  let admin: DatabaseClient
  let context: TenantTransactionContext
  const requests = new DiscoveryRequestStore()
  const jobs = new DiscoveryJobStore(new JobStore(new OutboxStore(outboxConfig), new EventStore()), requests)

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    const actor = await admin.user.create({ data: {
      emailNormalized: `discovery-job-${randomUUID()}@aivoya.local`, displayName: 'Discovery job author',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `discovery-job-${randomUUID()}`, name: 'Discovery jobs', createdById: actor.id,
    } })
    context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
  })

  afterAll(async () => admin.$disconnect())

  it('atomically accepts one request and job without creating a run under concurrent replay', async () => {
    const discoveryRequestId = randomUUID()
    const results = await Promise.all(Array.from({ length: 8 }, () => {
      const commandContext = { ...context, requestId: randomUUID() }
      return withTenantTransaction(commandContext, (tx) => jobs.createDiscoveryJob(tx, {
        ...commandContext,
        jobId: randomUUID(),
        discoveryRequestId,
        payload: requestPayload(context.tenantId),
        correlationId: randomUUID(),
        maxAttempts: 5,
      }))
    }))
    const jobId = results[0]!.job.id

    expect(new Set(results.map(({ request }) => request.id))).toEqual(new Set([discoveryRequestId]))
    expect(new Set(results.map(({ job }) => job.id))).toEqual(new Set([jobId]))
    expect(results.filter(({ created }) => created)).toHaveLength(1)
    await expect(Promise.all([
      admin.buyerDiscoveryRequest.count({ where: { tenantId: context.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: context.tenantId, type: 'buyer.discovery.v1' } }),
      admin.outboxEvent.count({ where: { tenantId: context.tenantId, backgroundJobId: jobId } }),
      admin.systemEvent.count({ where: { tenantId: context.tenantId, aggregateId: jobId } }),
      admin.buyerDiscoveryRun.count({ where: { tenantId: context.tenantId } }),
    ])).resolves.toEqual([1, 1, 1, 1, 0])
    await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: jobId } })).resolves.toMatchObject({
      type: 'buyer.discovery.v1',
      input: { discoveryRequestId },
      businessKey: `buyer-discovery-request:${discoveryRequestId}`,
    })
  })

  it('rejects payload tenant mismatch before writing any durable artifact', async () => {
    const before = await counts(context.tenantId)
    await expect(withTenantTransaction(context, (tx) => jobs.createDiscoveryJob(tx, {
      ...context,
      jobId: randomUUID(),
      discoveryRequestId: randomUUID(),
      payload: requestPayload(randomUUID()),
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_SCOPE_MISMATCH' })
    await expect(counts(context.tenantId)).resolves.toEqual(before)
  })

  it('rolls back the job, outbox, and event when request insertion fails', async () => {
    const invalidActorContext = { ...context, actorId: randomUUID(), requestId: randomUUID() }
    const before = await counts(context.tenantId)

    await expect(withTenantTransaction(invalidActorContext, (tx) => jobs.createDiscoveryJob(tx, {
      ...invalidActorContext,
      jobId: randomUUID(),
      discoveryRequestId: randomUUID(),
      payload: requestPayload(context.tenantId),
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))).rejects.toThrow()

    await expect(counts(context.tenantId)).resolves.toEqual(before)
  })

  it('loads only the tenant request owned by the executing background job', async () => {
    const discoveryRequestId = randomUUID()
    const accepted = await withTenantTransaction(context, (tx) => jobs.createDiscoveryJob(tx, {
      ...context,
      jobId: randomUUID(),
      discoveryRequestId,
      payload: requestPayload(context.tenantId),
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))

    await expect(withTenantTransaction(context, (tx) => requests.getForExecution(tx, {
      tenantId: context.tenantId,
      discoveryRequestId,
      backgroundJobId: accepted.job.id,
    }))).resolves.toMatchObject({ id: discoveryRequestId, backgroundJobId: accepted.job.id })
    await expect(withTenantTransaction(context, (tx) => requests.getForExecution(tx, {
      tenantId: context.tenantId,
      discoveryRequestId,
      backgroundJobId: randomUUID(),
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_JOB_MISMATCH' })

    const other = await admin.tenant.create({ data: {
      slug: `discovery-job-other-${randomUUID()}`, name: 'Other discovery jobs', createdById: context.actorId,
    } })
    const outsider = { ...context, tenantId: other.id, requestId: randomUUID() }
    await expect(withTenantTransaction(outsider, (tx) => requests.getForExecution(tx, {
      tenantId: outsider.tenantId,
      discoveryRequestId,
      backgroundJobId: accepted.job.id,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_NOT_FOUND' })
  })

  it('enforces append-only requests and least-privilege runtime grants', async () => {
    const discoveryRequestId = randomUUID()
    await withTenantTransaction(context, (tx) => jobs.createDiscoveryJob(tx, {
      ...context,
      jobId: randomUUID(),
      discoveryRequestId,
      payload: requestPayload(context.tenantId),
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))

    await expect(admin.buyerDiscoveryRequest.update({
      where: { id: discoveryRequestId }, data: { schemaVersion: 'mutated' },
    })).rejects.toThrow('buyer_discovery_requests is append-only')

    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    try {
      const privileges = await Promise.all([app, worker].map((client) => client.$queryRaw<Array<{
        canSelect: boolean
        canInsert: boolean
        canUpdate: boolean
        canDelete: boolean
      }>>`
        SELECT
          has_table_privilege(current_user, 'buyer_discovery_requests', 'SELECT') AS "canSelect",
          has_table_privilege(current_user, 'buyer_discovery_requests', 'INSERT') AS "canInsert",
          has_table_privilege(current_user, 'buyer_discovery_requests', 'UPDATE') AS "canUpdate",
          has_table_privilege(current_user, 'buyer_discovery_requests', 'DELETE') AS "canDelete"
      `))
      expect(privileges).toEqual([
        [{ canSelect: true, canInsert: true, canUpdate: false, canDelete: false }],
        [{ canSelect: true, canInsert: false, canUpdate: false, canDelete: false }],
      ])
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  async function counts(tenantId: string): Promise<number[]> {
    return Promise.all([
      admin.buyerDiscoveryRequest.count({ where: { tenantId } }),
      admin.backgroundJob.count({ where: { tenantId, type: 'buyer.discovery.v1' } }),
      admin.outboxEvent.count({ where: { tenantId } }),
      admin.systemEvent.count({ where: { tenantId } }),
    ])
  }
})

function requestPayload(tenantId: string): BuyerDiscoveryRequestPayload {
  return {
    schemaVersion: 'buyer-discovery/request-v1',
    tenantId,
    requestedAt: '2026-08-11T01:00:00.000Z',
    productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
    searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
    providerRequests: [{
      providerId: 'outscraper',
      providerRequestId: 'maps-request-1',
      requestFingerprint: 'c'.repeat(64),
      requestedAt: '2026-08-11T01:00:00.000Z',
      sourceConfidence: 0.8,
      request: { query: 'industrial bearing distributors in United States' },
    }],
  }
}
