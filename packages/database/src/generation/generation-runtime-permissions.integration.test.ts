import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'

describe('generation runtime lifecycle permissions', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const app = createDatabaseClient(fixture.urls.app)
  const worker = createDatabaseClient(fixture.urls.worker)
  let context: TenantTransactionContext
  let generationRecordId: string
  let generationInputKey: { tenantId: string; generationRecordId: string; knowledgeVersionId: string }

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `generation-permissions-${randomUUID()}@aivoya.local`, displayName: 'Generation Worker',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `generation-permissions-${randomUUID()}`, name: 'Generation permissions', createdById: actor.id,
    } })
    context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
    const job = await admin.backgroundJob.create({ data: {
      tenantId: tenant.id, type: 'content.generate-text.v1', businessKey: `permissions:${randomUUID()}`,
      status: 'RUNNING', requestedById: actor.id, requestId: context.requestId,
      input: { generationRecordId: randomUUID() }, maxAttempts: 5,
    } })
    const record = await admin.generationRecord.create({ data: {
      tenantId: tenant.id, backgroundJobId: job.id, purpose: 'EMAIL',
      promptTemplateKey: 'test', promptTemplateVersion: '1', requestHash: 'a'.repeat(64),
      requestSnapshot: { productId: randomUUID() }, reservedUnits: 1n, createdById: actor.id,
    } })
    generationRecordId = record.id
    const product = await admin.product.create({ data: {
      tenantId: tenant.id, name: 'Permissions product', createdById: actor.id, updatedById: actor.id,
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId: tenant.id, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actor.id, updatedById: actor.id,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId: tenant.id, entryId: entry.id, versionNumber: 1, title: 'Fact', body: 'Fact body',
      confidence: 90, origin: 'HUMAN_REVISED', createdById: actor.id,
    } })
    generationInputKey = { tenantId: tenant.id, generationRecordId: record.id, knowledgeVersionId: version.id }
    await admin.generationInput.create({ data: { ...generationInputKey, ordinal: 0 } })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect(), worker.$disconnect()]))

  it('lets the worker update only execution-result columns through legal transitions', async () => {
    const startedAt = new Date()
    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId },
      data: { status: 'RUNNING', startedAt },
    }))).rejects.toThrow(/RUNNING generation shape/i)

    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId },
      data: { status: 'RUNNING', providerKey: 'test', model: 'test-model', startedAt },
    }))).resolves.toMatchObject({ status: 'RUNNING', providerKey: 'test', model: 'test-model' })

    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId }, data: { requestHash: 'b'.repeat(64) },
    }))).rejects.toThrow(/permission denied|immutable/i)

    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId },
      data: { status: 'SUCCEEDED', responseHash: 'c'.repeat(64), responseSnapshot: { body: 'safe' },
        inputTokens: 1, outputTokens: 1, settledUnits: 1n, completedAt: new Date() },
    }))).resolves.toMatchObject({ status: 'SUCCEEDED', settledUnits: 1n })
    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId }, data: { status: 'RUNNING', startedAt: new Date() },
    }))).rejects.toThrow(/transition|terminal/i)
  })

  it('denies app mutation, worker insertion, and worker cross-tenant access', async () => {
    await expect(runtimeTransaction(app, context, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId }, data: { status: 'RUNNING' },
    }))).rejects.toThrow(/permission denied/i)

    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.create({ data: {
      tenantId: context.tenantId,
      backgroundJobId: randomUUID(),
      purpose: 'EMAIL',
      promptTemplateKey: 'forbidden',
      promptTemplateVersion: '1',
      requestHash: 'd'.repeat(64),
      requestSnapshot: {},
      createdById: context.actorId,
    } }))).rejects.toThrow(/permission denied/i)

    await expect(runtimeTransaction(worker, {
      ...context, tenantId: randomUUID(),
    }, (tx) => tx.generationRecord.update({
      where: { id: generationRecordId }, data: { status: 'RUNNING', startedAt: new Date() },
    }))).rejects.toThrow(/not found|operation.*failed/i)
  })

  it('rejects immutable request changes and deletion even for the bypass role', async () => {
    await expect(admin.generationRecord.update({
      where: { id: generationRecordId },
      data: { requestSnapshot: { productId: randomUUID(), purpose: 'tampered' } },
    })).rejects.toThrow(/request and provenance fields are immutable/i)

    await expect(admin.generationRecord.delete({
      where: { id: generationRecordId },
    })).rejects.toThrow(/append-only/i)
  })

  it('keeps immutable generation inputs append-only', async () => {
    await expect(admin.generationInput.update({
      where: { tenantId_generationRecordId_knowledgeVersionId: generationInputKey }, data: { ordinal: 2 },
    })).rejects.toThrow(/append-only/)
    await expect(admin.generationInput.delete({
      where: { tenantId_generationRecordId_knowledgeVersionId: generationInputKey },
    })).rejects.toThrow(/append-only/)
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
