import { describe, expect, it } from 'vitest'

import type { Prisma } from '../generated/prisma/client.js'
import { UploadStore, type FileUploadPurpose } from './upload-store.js'

const genericId = '11111111-1111-4111-8111-111111111111'
const contentId = '22222222-2222-4222-8222-222222222222'

describe('UploadStore purpose boundary', () => {
  it('hides another purpose and includes requiredPurpose in the same transition condition', async () => {
    const tx = fakeTransaction([
      upload(genericId, 'GENERIC'),
      upload(contentId, 'CONTENT_ASSET_WORKFLOW'),
    ])
    const store = new UploadStore()

    await expect(store.get(tx, genericId, 'CONTENT_ASSET_WORKFLOW')).resolves.toBeNull()
    await expect(store.get(tx, contentId, 'CONTENT_ASSET_WORKFLOW'))
      .resolves.toMatchObject({ id: contentId, purpose: 'CONTENT_ASSET_WORKFLOW' })
    await expect(store.markVerifying(tx, genericId, new Date(), 'CONTENT_ASSET_WORKFLOW'))
      .rejects.toMatchObject({ code: 'UPLOAD_NOT_FOUND' })
    await expect(store.markVerifying(tx, contentId, new Date(), 'CONTENT_ASSET_WORKFLOW'))
      .resolves.toMatchObject({ id: contentId, status: 'VERIFYING' })
  })

  it('defaults legacy callers to GENERIC while preserving server-set purpose at create', async () => {
    const tx = fakeTransaction([])
    const store = new UploadStore()
    await store.create(tx, createInput(genericId, 'GENERIC'))
    await store.create(tx, createInput(contentId, 'CONTENT_ASSET_WORKFLOW'))

    await expect(store.get(tx, genericId)).resolves.toMatchObject({ purpose: 'GENERIC' })
    await expect(store.get(tx, contentId)).resolves.toBeNull()
    await expect(store.get(tx, contentId, 'CONTENT_ASSET_WORKFLOW'))
      .resolves.toMatchObject({ purpose: 'CONTENT_ASSET_WORKFLOW' })
  })
})

function upload(id: string, purpose: FileUploadPurpose) {
  return {
    ...createInput(id, purpose),
    status: 'INITIATED',
    consumedAt: null,
  }
}

function createInput(id: string, purpose: FileUploadPurpose) {
  return {
    id,
    tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    purpose,
    providerKey: 'test',
    providerUploadId: `provider-${id}`,
    objectKey: `tenants/test/uploads/${id}/front.png`,
    originalName: 'front.png',
    declaredMimeType: 'image/png',
    declaredSize: 128n,
    partSize: 5_242_880n,
    partCount: 1,
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    createdById: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  }
}

function fakeTransaction(initial: Array<ReturnType<typeof upload>>): Prisma.TransactionClient {
  const rows = new Map(initial.map((row) => [row.id, { ...row }]))
  const fileUpload = {
    create: async ({ data }: { data: ReturnType<typeof createInput> }) => {
      const row = { ...data, status: 'INITIATED', consumedAt: null }
      rows.set(row.id, row)
      return row
    },
    findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const row = rows.get(String(where.id))
      return row && matches(row, where) ? row : null
    },
    updateMany: async ({ where, data }: {
      where: Record<string, unknown>
      data: Record<string, unknown>
    }) => {
      const row = rows.get(String(where.id))
      if (!row || !matches(row, where)) return { count: 0 }
      Object.assign(row, data)
      return { count: 1 }
    },
  }
  return { fileUpload } as unknown as Prisma.TransactionClient
}

function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  if (where.id !== undefined && row.id !== where.id) return false
  if (where.purpose !== undefined && row.purpose !== where.purpose) return false
  if (where.consumedAt === null && row.consumedAt !== null) return false
  if (typeof where.status === 'string' && row.status !== where.status) return false
  if (where.status && typeof where.status === 'object' && 'in' in where.status
    && !(where.status.in as unknown[]).includes(row.status)) return false
  return true
}
