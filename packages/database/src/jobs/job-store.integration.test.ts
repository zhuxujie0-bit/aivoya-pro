import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createDatabaseClient,
  type PrismaClient,
  withTenantTransaction,
  type TenantTransactionContext,
} from '../index.js'
import { EventStore } from '../events/event-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { jobQuotaOperationKeys } from './job-quota.js'
import { JobStore } from './job-store.js'

const outboxConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  maxAttempts: 20,
  maxAgeMs: 86_400_000,
  maxDelayMs: 300_000,
}

describe('durable echo jobs', () => {
  let admin: PrismaClient
  const store = new JobStore(new OutboxStore(outboxConfig), new EventStore())

  beforeAll(() => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('uses stable generation-specific quota operation keys', () => {
    const jobId = randomUUID()
    expect(jobQuotaOperationKeys(jobId, 3)).toEqual({
      reserve: `job:${jobId}:g3:reserve`,
      commit: `job:${jobId}:g3:commit`,
      release: `job:${jobId}:g3:release`,
    })
  })

  it('atomically creates an accepted job, queue Outbox row, and accepted event', async () => {
    const context = await seedTenant('store')
    const jobId = randomUUID()
    const correlationId = randomUUID()
    const created = await withTenantTransaction(context, (tx) => store.createEchoJob(tx, {
      ...context,
      jobId,
      businessKey: `echo:${randomUUID()}`,
      text: 'durable hello',
      correlationId,
      maxAttempts: 5,
    }))

    const state = await withTenantTransaction(context, async (tx) => ({
      job: await tx.backgroundJob.findUnique({ where: { id: created.id } }),
      outbox: await tx.outboxEvent.findMany({ where: { backgroundJobId: created.id } }),
      events: await tx.systemEvent.findMany({ where: { aggregateId: created.id } }),
      view: await store.getView(tx, created.id),
    }))

    expect(created.id).toBe(jobId)
    expect(state.job).toMatchObject({ status: 'ACCEPTED', generation: 0, maxAttempts: 5 })
    expect(state.outbox).toHaveLength(1)
    expect(state.outbox[0]).toMatchObject({
      destination: 'QUEUE',
      status: 'PENDING',
      eventType: 'system.test.echo.v1',
      dedupeKey: `job:${jobId}:0`,
    })
    expect(state.events).toHaveLength(1)
    expect(state.events[0]).toMatchObject({
      name: 'job.accepted',
      tenantId: context.tenantId,
      aggregateId: jobId,
      correlationId,
      actorId: context.actorId,
    })
    expect(state.view).toMatchObject({ id: jobId, status: 'ACCEPTED', attempts: 0, progress: 0 })
  })

  it('cannot read a job through another tenant transaction', async () => {
    const owner = await seedTenant('owner')
    const outsider = await seedTenant('outsider')
    const created = await withTenantTransaction(owner, (tx) => store.createEchoJob(tx, {
      ...owner,
      jobId: randomUUID(),
      businessKey: `echo:${randomUUID()}`,
      text: 'private',
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))

    await expect(withTenantTransaction(outsider, (tx) => store.getView(tx, created.id)))
      .rejects.toMatchObject({ code: 'P2025' })
  })

  async function seedTenant(label: string): Promise<TenantTransactionContext> {
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: { emailNormalized: `${label}-${suffix}@aivoya.local`, displayName: label },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `${label}-${suffix}`, name: label, createdById: actor.id },
    })
    return { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
  }
})
