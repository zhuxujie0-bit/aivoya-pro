import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { DigitalHumanRecoveryStore } from './digital-human-recovery-store.js'

describe('digital-human recovery persistence permissions', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const app = createDatabaseClient(fixture.urls.app)
  const store = new DigitalHumanRecoveryStore()
  const actorId = randomUUID()
  const tenantId = randomUUID()
  const generationRecordId = randomUUID()
  const backgroundJobId = randomUUID()
  const productId = randomUUID()
  const requestId = randomUUID()
  const recoveryState = {
    schemaVersion: 'digital-human-recovery/1', tenantId, productId, requestId,
    executionBinding: { jobId: backgroundJobId, generationRecordId, generation: 0 },
    submittedAttemptNumber: 1, videoId: 'video-123',
    provenance: {
      schemaVersion: 'digital-human-live-provenance/1',
      render: { providerId: 'heygen', videoId: 'video-123' },
    },
  }

  beforeAll(async () => {
    await admin.user.create({ data: {
      id: actorId, emailNormalized: `digital-recovery-${randomUUID()}@example.test`,
      displayName: 'Digital recovery actor',
    } })
    await admin.tenant.create({ data: {
      id: tenantId, slug: `digital-recovery-${randomUUID()}`, name: 'Digital recovery',
      createdById: actorId,
    } })
    await admin.backgroundJob.create({ data: {
      id: backgroundJobId, tenantId, type: 'content.asset.fixed-generation.v1',
      businessKey: `digital-recovery:${randomUUID()}`, status: 'RUNNING', generation: 0,
      attemptCount: 1, requestedById: actorId, requestId, input: { generationRecordId }, maxAttempts: 3,
    } })
    await admin.generationRecord.create({ data: {
      id: generationRecordId, tenantId, backgroundJobId, purpose: 'PRODUCT_INTRODUCTION',
      status: 'RUNNING', providerKey: 'heygen', model: 'heygen-v3',
      promptTemplateKey: 'content-asset/digital-human', promptTemplateVersion: 'live-generation/1',
      requestHash: 'a'.repeat(64), requestSnapshot: { productId }, startedAt: new Date(),
      createdById: actorId,
    } })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect(), app.$disconnect()]))

  it('lets only the tenant-scoped worker insert and read the immutable submission', async () => {
    await runtimeTransaction(worker, { tenantId, actorId, requestId }, (tx) => store.recordSubmitted(tx, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 0,
      submittedAttemptNumber: 1, providerId: 'heygen', providerOperationId: 'video-123',
      recoveryState,
    }))

    await expect(runtimeTransaction(worker, { tenantId, actorId, requestId }, (tx) => store.load(tx, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 0,
    }))).resolves.toEqual(recoveryState)
    await expect(runtimeTransaction(app, { tenantId, actorId, requestId }, (tx) =>
      tx.digitalHumanRecovery.findMany())).rejects.toThrow(/permission denied/i)
  })

  it('refuses duplicate, cross-tenant, stale-generation, update and delete paths', async () => {
    await expect(runtimeTransaction(worker, { tenantId, actorId, requestId }, (tx) => store.recordSubmitted(tx, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 0,
      submittedAttemptNumber: 1, providerId: 'heygen', providerOperationId: 'video-456',
      recoveryState: {
        ...recoveryState,
        submittedAttemptNumber: 1,
        videoId: 'video-456',
        provenance: {
          ...recoveryState.provenance,
          render: { providerId: 'heygen', videoId: 'video-456' },
        },
      },
    }))).rejects.toThrow(/unique constraint/i)
    await expect(runtimeTransaction(worker, { tenantId: randomUUID(), actorId, requestId }, (tx) => store.load(tx, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 0,
    }))).resolves.toBeNull()
    await expect(runtimeTransaction(worker, { tenantId, actorId, requestId }, (tx) => store.load(tx, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 1,
    }))).resolves.toBeNull()
    const row = await admin.digitalHumanRecovery.findFirstOrThrow({ where: { tenantId, generationRecordId } })
    await expect(admin.digitalHumanRecovery.update({ where: { id: row.id }, data: { providerOperationId: 'tampered' } }))
      .rejects.toThrow(/append-only/i)
    await expect(admin.digitalHumanRecovery.delete({ where: { id: row.id } }))
      .rejects.toThrow(/append-only/i)
  })
})

async function runtimeTransaction<T>(
  client: DatabaseClient,
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
    return callback(tx)
  })
}
