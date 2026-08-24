import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type PrismaClient } from '../index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { UploadStore } from './upload-store.js'

describe('UploadStore', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient
  let actorId: string
  let tenantA: TenantTransactionContext
  let tenantB: TenantTransactionContext
  const store = new UploadStore()

  beforeAll(async () => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: { emailNormalized: `upload-store-${suffix}@aivoya.local`, displayName: 'Upload Store Actor' },
    })
    actorId = actor.id
    const [first, second] = await Promise.all([
      admin.tenant.create({ data: { slug: `upload-store-a-${suffix}`, name: 'Upload A', createdById: actorId } }),
      admin.tenant.create({ data: { slug: `upload-store-b-${suffix}`, name: 'Upload B', createdById: actorId } }),
    ])
    tenantA = { tenantId: first.id, actorId, requestId: randomUUID() }
    tenantB = { tenantId: second.id, actorId, requestId: randomUUID() }
  })

  afterAll(async () => admin?.$disconnect())

  it('enforces legal transitions and consumes a completed upload exactly once', async () => {
    const uploadId = randomUUID()
    await withTenantTransaction(tenantA, (tx) => store.create(tx, uploadInput(uploadId, tenantA.tenantId)))
    await withTenantTransaction(tenantA, (tx) => store.markVerifying(tx, uploadId, new Date()))
    const completed = await withTenantTransaction(tenantA, (tx) => store.complete(tx, uploadId, {
      detectedMimeType: 'application/pdf', verifiedSize: 12n, sha256: 'a'.repeat(64), completedAt: new Date(),
    }))
    expect(completed.status).toBe('COMPLETED')

    await expect(withTenantTransaction(tenantA, (tx) => store.consume(tx, uploadId, {
      consumerType: 'PRODUCT_FILE', consumerId: randomUUID(), consumedAt: new Date(),
    }))).resolves.toMatchObject({ status: 'COMPLETED', consumerType: 'PRODUCT_FILE' })
    await expect(withTenantTransaction(tenantA, (tx) => store.consume(tx, uploadId, {
      consumerType: 'PRODUCT_FILE', consumerId: randomUUID(), consumedAt: new Date(),
    }))).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' })
  })

  it('allows only one optimistic transition winner and hides other tenants', async () => {
    const uploadId = randomUUID()
    await withTenantTransaction(tenantA, (tx) => store.create(tx, uploadInput(uploadId, tenantA.tenantId)))
    const outcomes = await Promise.allSettled([
      withTenantTransaction(tenantA, (tx) => store.markVerifying(tx, uploadId, new Date())),
      withTenantTransaction(tenantA, (tx) => store.markVerifying(tx, uploadId, new Date())),
    ])
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter(({ status }) => status === 'rejected')).toHaveLength(1)
    await expect(withTenantTransaction(tenantB, (tx) => store.get(tx, uploadId))).resolves.toBeNull()
  })

  it('expires only overdue incomplete uploads and rejects further completion', async () => {
    const uploadId = randomUUID()
    await withTenantTransaction(tenantA, (tx) => store.create(tx, {
      ...uploadInput(uploadId, tenantA.tenantId), expiresAt: new Date(Date.now() - 1_000),
    }))
    await expect(withTenantTransaction(tenantA, (tx) => store.expire(tx, uploadId, new Date())))
      .resolves.toMatchObject({ status: 'EXPIRED' })
    await expect(withTenantTransaction(tenantA, (tx) => store.markVerifying(tx, uploadId, new Date())))
      .rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' })
  })

  it('moves an interrupted verification to a terminal failed state', async () => {
    const uploadId = randomUUID()
    await withTenantTransaction(tenantA, (tx) => store.create(tx, uploadInput(uploadId, tenantA.tenantId)))
    await withTenantTransaction(tenantA, (tx) => store.markVerifying(tx, uploadId, new Date()))
    await expect(withTenantTransaction(tenantA, (tx) => store.fail(tx, uploadId)))
      .resolves.toMatchObject({ status: 'FAILED' })
    await expect(withTenantTransaction(tenantA, (tx) => store.complete(tx, uploadId, {
      detectedMimeType: 'application/pdf', verifiedSize: 12n, sha256: 'a'.repeat(64), completedAt: new Date(),
    }))).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' })
  })

  it('keeps server-set purpose immutable and hides it from the other purpose', async () => {
    const uploadId = randomUUID()
    await withTenantTransaction(tenantA, (tx) => store.create(tx, {
      ...uploadInput(uploadId, tenantA.tenantId),
      purpose: 'CONTENT_ASSET_WORKFLOW',
    }))

    await expect(withTenantTransaction(tenantA, (tx) => store.get(tx, uploadId)))
      .resolves.toBeNull()
    await expect(withTenantTransaction(
      tenantA,
      (tx) => store.get(tx, uploadId, 'CONTENT_ASSET_WORKFLOW'),
    )).resolves.toMatchObject({ purpose: 'CONTENT_ASSET_WORKFLOW' })
    await expect(withTenantTransaction(tenantA, (tx) => tx.fileUpload.update({
      where: { id: uploadId },
      data: { purpose: 'GENERIC' },
    }))).rejects.toThrow(/purpose is immutable/u)
  })

  function uploadInput(id: string, tenantId: string) {
    return {
      id,
      tenantId,
      purpose: 'GENERIC' as const,
      providerKey: 'test',
      providerUploadId: `provider-${id}`,
      objectKey: `tenants/${tenantId}/uploads/${id}/manual.pdf`,
      originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf',
      declaredSize: 12n,
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date(Date.now() + 60_000),
      createdById: actorId,
    }
  }
})
