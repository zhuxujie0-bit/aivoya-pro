import { randomUUID } from 'node:crypto'

import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction } from '../tenant-transaction.js'
import { UploadStore } from '../uploads/upload-store.js'
import { ProductStore } from './product-store.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

describe('ProductStore', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const store = new ProductStore(new UploadStore())
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({
      data: { emailNormalized: `products-${randomUUID()}@aivoya.local`, displayName: 'Products' },
    })
    actorId = actor.id
    tenantId = (await admin.tenant.create({
      data: { slug: `products-${randomUUID()}`, name: 'Products', createdById: actor.id },
    })).id
  })
  afterAll(async () => admin.$disconnect())

  it('supports stable CRUD, optimistic updates, one-time file attachment, and archive rejection', async () => {
    const context = () => ({ tenantId, actorId, requestId: randomUUID() })
    const first = await withTenantTransaction(context(), (tx) => store.create(tx, {
      tenantId, actorId, name: 'First', description: 'One',
    }))
    const second = await withTenantTransaction(context(), (tx) => store.create(tx, {
      tenantId, actorId, name: 'Second', description: null,
    }))
    await admin.$executeRaw`
      UPDATE products
      SET created_at = CASE WHEN id = ${first.id}::uuid
        THEN '2099-01-01T00:00:00.123900Z'::timestamptz
        ELSE '2099-01-01T00:00:00.123100Z'::timestamptz END
      WHERE id IN (${first.id}::uuid, ${second.id}::uuid)
    `
    const page = await withTenantTransaction(context(), (tx) => store.list(tx, { limit: 1 }))
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).not.toBeNull()
    const next = await withTenantTransaction(context(), (tx) => store.list(tx, {
      limit: 1, cursor: page.nextCursor!,
    }))
    expect(new Set([...page.items, ...next.items].map(({ id }) => id))).toEqual(new Set([first.id, second.id]))
    await expect(withTenantTransaction(context(), (tx) => store.list(tx, {
      limit: 1, cursor: Buffer.from('{"createdAt":"2026-01-01","id":"bad"}').toString('base64url'),
    }))).rejects.toThrow('INVALID_CURSOR')

    await expect(withTenantTransaction(context(), (tx) => store.update(tx, {
      id: first.id, version: 99, actorId, name: 'stale',
    }))).rejects.toMatchObject({ code: 'PRODUCT_VERSION_CONFLICT' })
    const updated = await withTenantTransaction(context(), (tx) => store.update(tx, {
      id: first.id, version: first.version, actorId, name: 'First Updated', description: null,
    }))
    expect(updated).toMatchObject({ name: 'First Updated', description: null, version: 2 })

    const uploadId = await seedCompletedUpload()
    const file = await withTenantTransaction(context(), (tx) => store.attachFile(tx, {
      productId: first.id, uploadId, actorId,
    }))
    expect(file).toMatchObject({ productId: first.id, mimeType: 'application/pdf', kind: 'DOCUMENT' })
    await expect(withTenantTransaction(context(), (tx) => store.attachFile(tx, {
      productId: second.id, uploadId, actorId,
    }))).rejects.toMatchObject({ code: 'PRODUCT_FILE_ALREADY_CONSUMED' })

    const archived = await withTenantTransaction(context(), (tx) => store.archive(tx, first.id, actorId))
    expect(archived.status).toBe('ARCHIVED')
    const archivedUploadId = await seedCompletedUpload()
    await expect(withTenantTransaction(context(), (tx) => store.attachFile(tx, {
      productId: first.id, uploadId: archivedUploadId, actorId,
    }))).rejects.toMatchObject({ code: 'PRODUCT_ARCHIVED' })
  })

  it('serializes concurrent archive and rejects attachment after archive wins the product lock', async () => {
    const context = () => ({ tenantId, actorId, requestId: randomUUID() })
    const product = await withTenantTransaction(context(), (tx) => store.create(tx, {
      tenantId, actorId, name: 'Concurrent archive',
    }))
    const archived = await Promise.all(Array.from({ length: 8 }, () =>
      withTenantTransaction(context(), (tx) => store.archive(tx, product.id, actorId))))
    expect(archived.every(({ version, status }) => version === 2 && status === 'ARCHIVED')).toBe(true)
    await expect(admin.product.findUniqueOrThrow({ where: { id: product.id } }))
      .resolves.toMatchObject({ version: 2, status: 'ARCHIVED' })

    const raceProduct = await withTenantTransaction(context(), (tx) => store.create(tx, {
      tenantId, actorId, name: 'Archive attachment race',
    }))
    const uploadId = await seedCompletedUpload()
    let locked!: () => void
    const hasLock = new Promise<void>((resolve) => { locked = resolve })
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const archive = withTenantTransaction(context(), async (tx) => {
      await tx.product.updateMany({
        where: { id: raceProduct.id, status: 'ACTIVE' },
        data: { status: 'ARCHIVED', version: { increment: 1 }, updatedById: actorId },
      })
      locked()
      await gate
    })
    await hasLock
    const attachment = withTenantTransaction(context(), (tx) => store.attachFile(tx, {
      productId: raceProduct.id, uploadId, actorId,
    }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    await archive
    await expect(attachment).rejects.toMatchObject({ code: 'PRODUCT_ARCHIVED' })
  })

  it('soft-removes only the selected product-file association and replays its deleted view', async () => {
    const context = () => ({ tenantId, actorId, requestId: randomUUID() })
    const product = await withTenantTransaction(context(), (tx) => store.create(tx, {
      tenantId, actorId, name: 'Remove source',
    }))
    const uploadId = await seedCompletedUpload()
    const attached = await withTenantTransaction(context(), (tx) => store.attachFile(tx, {
      productId: product.id, uploadId, actorId,
    }))
    const uploadBefore = await admin.fileUpload.findUniqueOrThrow({ where: { id: uploadId } })

    const removed = await withTenantTransaction(context(), (tx) => store.removeFile(tx, {
      productId: product.id, productFileId: attached.id,
    }))
    expect(removed).toMatchObject({ changed: true, file: { id: attached.id, productId: product.id, status: 'DELETED' } })
    expect(removed.file.deletedAt).toBeInstanceOf(Date)
    await expect(withTenantTransaction(context(), (tx) => store.listFiles(tx, product.id, { limit: 10 })))
      .resolves.toMatchObject({ items: [] })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: uploadId } }))
      .resolves.toMatchObject({
        id: uploadId,
        objectKey: uploadBefore.objectKey,
        status: 'COMPLETED',
        consumedAt: uploadBefore.consumedAt,
      })

    const replay = await withTenantTransaction(context(), (tx) => store.removeFile(tx, {
      productId: product.id, productFileId: attached.id,
    }))
    expect(replay).toMatchObject({ changed: false, file: { id: attached.id, status: 'DELETED', deletedAt: removed.file.deletedAt } })
  })

  async function seedCompletedUpload(): Promise<string> {
    const upload = await admin.fileUpload.create({ data: {
      tenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${tenantId}/uploads/${randomUUID()}/manual.pdf`, originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf',
      verifiedSize: 10n, sha256: 'a'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: actorId,
    } })
    return upload.id
  }
})
