import type { Prisma } from '../generated/prisma/client.js'
import { JobStore } from '../jobs/job-store.js'

export type ProductJobStoreErrorCode =
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_ARCHIVED'
  | 'PRODUCT_FILE_NOT_FOUND'
  | 'PRODUCT_FILE_UNAVAILABLE'

export class ProductJobStoreError extends Error {
  constructor(readonly code: ProductJobStoreErrorCode) {
    super(code)
    this.name = 'ProductJobStoreError'
  }
}

export type CreateParseJobInput = Readonly<{
  jobId: string
  parseJobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  productId: string
  productFileId: string
  pipelineVersion: string
  maxAttempts: number
}>

export class ProductJobStore {
  constructor(private readonly jobs: JobStore) {}

  async createParseJob(
    tx: Prisma.TransactionClient,
    input: CreateParseJobInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    const businessKey = `product-parse:${input.productFileId}:${input.pipelineVersion}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${businessKey}`}, ${0n}))`

    const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      SELECT id, status::text AS status
      FROM products
      WHERE id = ${input.productId}::uuid
      FOR UPDATE
    `
    if (!product) throw new ProductJobStoreError('PRODUCT_NOT_FOUND')
    if (product.status !== 'ACTIVE') throw new ProductJobStoreError('PRODUCT_ARCHIVED')

    const file = await tx.productFile.findFirst({
      where: { id: input.productFileId, productId: input.productId, deletedAt: null },
      select: { id: true, status: true },
    })
    if (!file) throw new ProductJobStoreError('PRODUCT_FILE_NOT_FOUND')

    const existing = await tx.parseJob.findUnique({
      where: { tenantId_productFileId_pipelineVersion: {
        tenantId: input.tenantId,
        productFileId: input.productFileId,
        pipelineVersion: input.pipelineVersion,
      } },
      include: { backgroundJob: true },
    })
    if (existing) return { created: false as const, parseJob: existing, job: existing.backgroundJob }
    if (!['READY', 'PARSED', 'FAILED'].includes(file.status)) {
      throw new ProductJobStoreError('PRODUCT_FILE_UNAVAILABLE')
    }

    await beforeCreate()

    const job = await this.jobs.createProductParseJob(tx, {
      ...input,
      businessKey,
    })
    const parseJob = await tx.parseJob.create({ data: {
      id: input.parseJobId,
      tenantId: input.tenantId,
      productId: input.productId,
      productFileId: input.productFileId,
      backgroundJobId: job.id,
      pipelineVersion: input.pipelineVersion,
      requestedById: input.actorId,
    } })
    return { created: true as const, parseJob, job }
  }

  async listParseJobs(tx: Prisma.TransactionClient, input: {
    productId: string
    limit: number
    cursor?: string | undefined
  }) {
    const product = await tx.product.findUnique({ where: { id: input.productId }, select: { id: true } })
    if (!product) throw new ProductJobStoreError('PRODUCT_NOT_FOUND')
    const cursor = input.cursor ? decodeCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.parseJob.findFirst({
        where: { id: cursor.id, productId: input.productId },
        select: { createdAt: true },
      })
      if (!anchor || anchor.createdAt.toISOString() !== cursor.createdAt.toISOString()) {
        throw new RangeError('INVALID_CURSOR')
      }
    }
    const rows = await tx.parseJob.findMany({
      where: { productId: input.productId },
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      include: { backgroundJob: true },
    })
    const hasMore = rows.length > input.limit
    const items = hasMore ? rows.slice(0, input.limit) : rows
    const last = items.at(-1)
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }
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
