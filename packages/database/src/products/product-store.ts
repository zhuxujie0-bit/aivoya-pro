import { randomUUID } from 'node:crypto'

import type { Prisma } from '../generated/prisma/client.js'
import { UploadStore, UploadStoreError } from '../uploads/upload-store.js'

export type ProductStoreErrorCode =
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_ARCHIVED'
  | 'PRODUCT_VERSION_CONFLICT'
  | 'UPLOAD_NOT_FOUND'
  | 'UPLOAD_STATE_CONFLICT'
  | 'PRODUCT_FILE_ALREADY_CONSUMED'
  | 'PRODUCT_FILE_NOT_FOUND'

export class ProductStoreError extends Error {
  constructor(readonly code: ProductStoreErrorCode) {
    super(code)
    this.name = 'ProductStoreError'
  }
}

export class ProductStore {
  constructor(private readonly uploads = new UploadStore()) {}

  create(tx: Prisma.TransactionClient, input: {
    tenantId: string; actorId: string; name: string; description?: string | null
  }) {
    return tx.product.create({ data: {
      tenantId: input.tenantId,
      name: input.name,
      description: input.description ?? null,
      createdById: input.actorId,
      updatedById: input.actorId,
    } })
  }

  get(tx: Prisma.TransactionClient, id: string) {
    return tx.product.findUnique({
      where: { id },
      include: { _count: { select: {
        files: { where: { deletedAt: null } },
        knowledgeEntries: { where: { deletedAt: null } },
      } } },
    })
  }

  async list(tx: Prisma.TransactionClient, input: { limit: number; cursor?: string | undefined }) {
    const cursor = input.cursor ? decodeCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.product.findUnique({ where: { id: cursor.id }, select: { createdAt: true } })
      if (!anchor || anchor.createdAt.toISOString() !== cursor.createdAt.toISOString()) {
        throw new RangeError('INVALID_CURSOR')
      }
    }
    const rows = await tx.product.findMany({
      // 已删除（归档）的产品不进列表；单查 get 仍可读，供详情页展示"已删除"兜底。
      where: { status: 'ACTIVE' },
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      include: { _count: { select: {
        files: { where: { deletedAt: null } },
        knowledgeEntries: { where: { deletedAt: null } },
      } } },
    })
    const hasMore = rows.length > input.limit
    const items = hasMore ? rows.slice(0, input.limit) : rows
    const last = items.at(-1)
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async update(tx: Prisma.TransactionClient, input: {
    id: string; version: number; actorId: string; name?: string | undefined; description?: string | null | undefined
  }) {
    const result = await tx.product.updateMany({
      where: { id: input.id, version: input.version, status: 'ACTIVE' },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined ? {} : { description: input.description }),
        updatedById: input.actorId,
        version: { increment: 1 },
      },
    })
    if (result.count === 0) await this.throwProductConflict(tx, input.id)
    return tx.product.findUniqueOrThrow({ where: { id: input.id } })
  }

  async archive(tx: Prisma.TransactionClient, id: string, actorId: string) {
    const updated = await tx.product.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'ARCHIVED', updatedById: actorId, version: { increment: 1 } },
    })
    const product = await tx.product.findUnique({ where: { id } })
    if (!product) throw new ProductStoreError('PRODUCT_NOT_FOUND')
    if (updated.count === 0 && product.status !== 'ARCHIVED') {
      throw new ProductStoreError('PRODUCT_VERSION_CONFLICT')
    }
    return product
  }

  async attachFile(tx: Prisma.TransactionClient, input: {
    productId: string; uploadId: string; actorId: string
  }) {
    const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      SELECT id, status::text AS status
      FROM products
      WHERE id = ${input.productId}::uuid
      FOR UPDATE
    `
    if (!product) throw new ProductStoreError('PRODUCT_NOT_FOUND')
    if (product.status !== 'ACTIVE') throw new ProductStoreError('PRODUCT_ARCHIVED')
    const upload = await this.uploads.get(tx, input.uploadId)
    if (!upload) throw new ProductStoreError('UPLOAD_NOT_FOUND')
    if (upload.consumedAt) throw new ProductStoreError('PRODUCT_FILE_ALREADY_CONSUMED')
    if (upload.status !== 'COMPLETED' || !upload.detectedMimeType || !upload.verifiedSize || !upload.sha256) {
      throw new ProductStoreError('UPLOAD_STATE_CONFLICT')
    }
    const id = randomUUID()
    try {
      await this.uploads.consume(tx, upload.id, {
        consumerType: 'PRODUCT_FILE', consumerId: id, consumedAt: new Date(),
      })
    } catch (error) {
      if (error instanceof UploadStoreError) throw new ProductStoreError('PRODUCT_FILE_ALREADY_CONSUMED')
      throw error
    }
    return tx.productFile.create({ data: {
      id,
      tenantId: upload.tenantId,
      productId: product.id,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: upload.detectedMimeType,
      size: upload.verifiedSize,
      sha256: upload.sha256,
      kind: productFileKindForMimeType(upload.detectedMimeType),
      createdById: input.actorId,
    } })
  }

  async listFiles(tx: Prisma.TransactionClient, productId: string, input: { limit: number; cursor?: string | undefined }) {
    const product = await tx.product.findUnique({ where: { id: productId }, select: { id: true } })
    if (!product) throw new ProductStoreError('PRODUCT_NOT_FOUND')
    const cursor = input.cursor ? decodeCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.productFile.findFirst({
        where: { id: cursor.id, productId, deletedAt: null }, select: { createdAt: true },
      })
      if (!anchor || anchor.createdAt.toISOString() !== cursor.createdAt.toISOString()) {
        throw new RangeError('INVALID_CURSOR')
      }
    }
    const rows = await tx.productFile.findMany({
      where: {
        productId,
        deletedAt: null,
      },
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
    })
    const hasMore = rows.length > input.limit
    const items = hasMore ? rows.slice(0, input.limit) : rows
    const last = items.at(-1)
    return { items, nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null }
  }

  async removeFile(tx: Prisma.TransactionClient, input: { productId: string; productFileId: string }) {
    const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      SELECT id, status::text AS status
      FROM products
      WHERE id = ${input.productId}::uuid
      FOR UPDATE
    `
    // Source association lookups deliberately do not disclose whether the product exists.
    if (!product) throw new ProductStoreError('PRODUCT_FILE_NOT_FOUND')
    if (product.status !== 'ACTIVE') throw new ProductStoreError('PRODUCT_ARCHIVED')

    const [file] = await tx.$queryRaw<Array<{ id: string; status: 'READY' | 'PROCESSING' | 'PARSED' | 'FAILED' | 'DELETED' }>>`
      SELECT id, status::text AS status
      FROM product_files
      WHERE id = ${input.productFileId}::uuid
        AND product_id = ${input.productId}::uuid
      FOR UPDATE
    `
    if (!file) throw new ProductStoreError('PRODUCT_FILE_NOT_FOUND')

    if (file.status === 'DELETED') {
      return { file: await tx.productFile.findUniqueOrThrow({ where: { id: file.id } }), changed: false as const, previousStatus: 'DELETED' as const }
    }
    const removed = await tx.productFile.update({
      where: { id: file.id },
      data: { status: 'DELETED', deletedAt: new Date() },
    })
    return { file: removed, changed: true as const, previousStatus: file.status }
  }

  private async throwProductConflict(tx: Prisma.TransactionClient, id: string): Promise<never> {
    const current = await tx.product.findUnique({ where: { id }, select: { status: true } })
    if (!current) throw new ProductStoreError('PRODUCT_NOT_FOUND')
    if (current.status === 'ARCHIVED') throw new ProductStoreError('PRODUCT_ARCHIVED')
    throw new ProductStoreError('PRODUCT_VERSION_CONFLICT')
  }
}

export function productFileKindForMimeType(mimeType: string): 'DOCUMENT' | 'IMAGE' | 'VIDEO' | 'ARCHIVE' | 'OTHER' {
  if (mimeType.startsWith('image/')) return 'IMAGE'
  if (mimeType.startsWith('video/')) return 'VIDEO'
  if (mimeType === 'application/zip') return 'ARCHIVE'
  if (mimeType.startsWith('text/') || mimeType === 'application/pdf'
    || mimeType === 'application/msword' || mimeType === 'application/vnd.ms-excel'
    || mimeType.startsWith('application/vnd.openxmlformats-officedocument')) return 'DOCUMENT'
  return 'OTHER'
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString('base64url')
}

function decodeCursor(value: string): { createdAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { createdAt?: unknown; id?: unknown }
    const createdAt = new Date(String(parsed.createdAt))
    if (Number.isNaN(createdAt.getTime()) || typeof parsed.id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(parsed.id)) {
      throw new Error()
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new RangeError('INVALID_CURSOR')
  }
}
