import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createDatabaseClient,
  EventStore,
  JobStore,
  OutboxStore,
  type PrismaClient,
  type TenantTransactionContext,
  withTenantTransaction,
} from '../index.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { ProductJobStore } from './product-job-store.js'

const outboxConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  maxAttempts: 20,
  maxAgeMs: 86_400_000,
  maxDelayMs: 300_000,
}

describe('product parse job store', () => {
  let admin: PrismaClient
  const store = new ProductJobStore(new JobStore(new OutboxStore(outboxConfig), new EventStore()))

  beforeAll(() => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('atomically creates one parse request, durable job, Outbox row, and accepted event', async () => {
    const fixture = await seedProductFile('atomic')
    const result = await withTenantTransaction(fixture.context, (tx) => store.createParseJob(tx, {
      ...fixture.context,
      jobId: randomUUID(),
      parseJobId: randomUUID(),
      productId: fixture.productId,
      productFileId: fixture.productFileId,
      pipelineVersion: 'v1',
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))

    expect(result.created).toBe(true)
    const state = await withTenantTransaction(fixture.context, async (tx) => ({
      parseJobs: await tx.parseJob.findMany({ where: { productFileId: fixture.productFileId } }),
      jobs: await tx.backgroundJob.findMany({ where: { id: result.job.id } }),
      outbox: await tx.outboxEvent.findMany({ where: { backgroundJobId: result.job.id } }),
      events: await tx.systemEvent.findMany({ where: { aggregateId: result.job.id } }),
    }))
    expect(state.parseJobs).toEqual([expect.objectContaining({
      id: result.parseJob.id,
      productId: fixture.productId,
      productFileId: fixture.productFileId,
      pipelineVersion: 'v1',
    })])
    expect(state.jobs).toEqual([expect.objectContaining({
      type: 'product.parse.v1',
      businessKey: `product-parse:${fixture.productFileId}:v1`,
      input: { parseJobId: result.parseJob.id },
    })])
    expect(state.outbox).toHaveLength(1)
    expect(state.events).toEqual([expect.objectContaining({ name: 'job.accepted' })])
  })

  it('returns one business result under twenty concurrent identical requests', async () => {
    const fixture = await seedProductFile('concurrent')
    const results = await Promise.all(Array.from({ length: 20 }, () => withTenantTransaction(
      { ...fixture.context, requestId: randomUUID() },
      (tx) => store.createParseJob(tx, {
        ...fixture.context,
        requestId: randomUUID(),
        jobId: randomUUID(),
        parseJobId: randomUUID(),
        productId: fixture.productId,
        productFileId: fixture.productFileId,
        pipelineVersion: 'v1',
        correlationId: randomUUID(),
        maxAttempts: 5,
      }),
    )))

    expect(new Set(results.map(({ job }) => job.id)).size).toBe(1)
    expect(results.filter(({ created }) => created)).toHaveLength(1)
    await expect(Promise.all([
      admin.parseJob.count({ where: { tenantId: fixture.context.tenantId, productFileId: fixture.productFileId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.context.tenantId, type: 'product.parse.v1' } }),
      admin.outboxEvent.count({ where: { tenantId: fixture.context.tenantId } }),
      admin.systemEvent.count({ where: { tenantId: fixture.context.tenantId } }),
    ])).resolves.toEqual([1, 1, 1, 1])
  })

  it('rejects archived products and cross-tenant product/file links', async () => {
    const owner = await seedProductFile('owner')
    const outsider = await seedProductFile('outsider')
    await admin.product.update({ where: { id: owner.productId }, data: { status: 'ARCHIVED' } })

    await expect(withTenantTransaction(owner.context, (tx) => store.createParseJob(tx, {
      ...owner.context,
      jobId: randomUUID(), parseJobId: randomUUID(), productId: owner.productId,
      productFileId: owner.productFileId, pipelineVersion: 'v1', correlationId: randomUUID(), maxAttempts: 5,
    }))).rejects.toMatchObject({ code: 'PRODUCT_ARCHIVED' })

    await expect(withTenantTransaction(outsider.context, (tx) => store.createParseJob(tx, {
      ...outsider.context,
      jobId: randomUUID(), parseJobId: randomUUID(), productId: owner.productId,
      productFileId: owner.productFileId, pipelineVersion: 'v1', correlationId: randomUUID(), maxAttempts: 5,
    }))).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' })
  })

  it('serializes archive before parse acceptance on the product row lock', async () => {
    const fixture = await seedProductFile('archive-race')
    let locked!: () => void
    const hasLock = new Promise<void>((resolve) => { locked = resolve })
    let release!: () => void
    const mayCommit = new Promise<void>((resolve) => { release = resolve })
    const archive = withTenantTransaction(fixture.context, async (tx) => {
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${fixture.productId}::uuid FOR UPDATE`
      locked()
      await mayCommit
      await tx.product.update({ where: { id: fixture.productId }, data: { status: 'ARCHIVED' } })
    })
    await hasLock
    const parse = withTenantTransaction({ ...fixture.context, requestId: randomUUID() }, (tx) => store.createParseJob(tx, {
      ...fixture.context,
      requestId: randomUUID(),
      jobId: randomUUID(), parseJobId: randomUUID(), productId: fixture.productId,
      productFileId: fixture.productFileId, pipelineVersion: 'v1', correlationId: randomUUID(), maxAttempts: 5,
    }))
    release()
    await archive
    await expect(parse).rejects.toMatchObject({ code: 'PRODUCT_ARCHIVED' })
    await expect(admin.parseJob.count({ where: { tenantId: fixture.context.tenantId } })).resolves.toBe(0)
  })

  async function seedProductFile(label: string) {
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: { emailNormalized: `${label}-${suffix}@aivoya.local`, displayName: label },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `${label}-${suffix}`, name: label, createdById: actor.id },
    })
    const product = await admin.product.create({
      data: { tenantId: tenant.id, name: label, createdById: actor.id, updatedById: actor.id },
    })
    const upload = await admin.fileUpload.create({ data: {
      tenantId: tenant.id,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey: `tenants/${tenant.id}/uploads/${randomUUID()}/source.pdf`,
      originalName: 'source.pdf',
      declaredMimeType: 'application/pdf',
      declaredSize: 10n,
      detectedMimeType: 'application/pdf',
      verifiedSize: 10n,
      sha256: 'a'.repeat(64),
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date(Date.now() + 60_000),
      completedAt: new Date(),
      consumedAt: new Date(),
      consumerType: 'PRODUCT_FILE',
      consumerId: randomUUID(),
      createdById: actor.id,
    } })
    const file = await admin.productFile.create({ data: {
      id: upload.consumerId!,
      tenantId: tenant.id,
      productId: product.id,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: upload.detectedMimeType!,
      size: upload.verifiedSize!,
      sha256: upload.sha256!,
      kind: 'DOCUMENT',
      createdById: actor.id,
    } })
    const context: TenantTransactionContext = {
      tenantId: tenant.id,
      actorId: actor.id,
      requestId: randomUUID(),
    }
    return { context, productId: product.id, productFileId: file.id }
  }
})
