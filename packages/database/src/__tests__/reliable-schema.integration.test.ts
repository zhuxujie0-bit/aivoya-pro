import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient, type PrismaClient } from '../index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'

describe('reliable jobs schema', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient

  beforeAll(() => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('hides tenant A jobs from tenant B and blocks cross-tenant outbox references', async () => {
    const { first, second } = await seedTwoTenants()
    const job = await withTenantTransaction(first.context, (tx) => tx.backgroundJob.create({
      data: {
        tenantId: first.context.tenantId,
        type: 'system.test.echo.v1',
        businessKey: 'echo:a',
        input: { text: 'a' },
        status: 'ACCEPTED',
        requestedById: first.context.actorId,
        requestId: first.context.requestId,
      },
    }))

    await expect(withTenantTransaction(second.context, (tx) => tx.backgroundJob.findUnique({
      where: { id: job.id },
    }))).resolves.toBeNull()

    await expect(withTenantTransaction(second.context, (tx) => tx.outboxEvent.create({
      data: {
        tenantId: second.context.tenantId,
        backgroundJobId: job.id,
        destination: 'QUEUE',
        eventType: 'system.test.echo.v1',
        schemaVersion: 1,
        aggregateType: 'background_job',
        aggregateId: job.id,
        dedupeKey: `job:${job.id}:0`,
        internalPayload: {},
        publicPayload: {},
      },
    }))).rejects.toMatchObject({ code: 'P2003' })
  })

  it('rejects updates and deletes on append-only attempt and dead-letter tables', async () => {
    const { first } = await seedTwoTenants()
    const job = await admin.backgroundJob.create({
      data: {
        tenantId: first.context.tenantId,
        type: 'system.test.echo.v1',
        businessKey: `echo:${randomUUID()}`,
        input: { text: 'a' },
        requestedById: first.context.actorId,
        requestId: first.context.requestId,
      },
    })
    const attempt = await admin.jobAttempt.create({
      data: {
        tenantId: first.context.tenantId,
        backgroundJobId: job.id,
        generation: 0,
        attemptNumber: 1,
        workerId: 'test-worker',
        startedAt: new Date(),
      },
    })
    const deadLetter = await admin.deadLetterEntry.create({
      data: {
        tenantId: first.context.tenantId,
        backgroundJobId: job.id,
        generation: 0,
        reasonCode: 'TEST',
        safeError: {},
      },
    })

    await expect(admin.$executeRawUnsafe(
      'UPDATE job_attempts SET error_code = $1 WHERE id = $2', 'changed', attempt.id,
    )).rejects.toThrow(/append-only/)
    await expect(admin.$executeRawUnsafe(
      'DELETE FROM dead_letter_entries WHERE id = $1', deadLetter.id,
    )).rejects.toThrow(/append-only/)
  })

  async function seedTwoTenants(): Promise<{
    first: { context: TenantTransactionContext }
    second: { context: TenantTransactionContext }
  }> {
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: { emailNormalized: `reliable-${suffix}@aivoya.local`, displayName: 'Reliable schema actor' },
    })
    const [firstTenant, secondTenant] = await Promise.all([
      admin.tenant.create({ data: { slug: `reliable-a-${suffix}`, name: 'Reliable A', createdById: actor.id } }),
      admin.tenant.create({ data: { slug: `reliable-b-${suffix}`, name: 'Reliable B', createdById: actor.id } }),
    ])
    return {
      first: { context: { tenantId: firstTenant.id, actorId: actor.id, requestId: randomUUID() } },
      second: { context: { tenantId: secondTenant.id, actorId: actor.id, requestId: randomUUID() } },
    }
  }
})
