import { randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import { PERMISSION_KEYS, type PermissionKey } from '@aivoya/contracts'
import {
  CONTENT_GENERATION_ENTITLEMENT_KEY,
  PRODUCT_PARSE_ENTITLEMENT_KEY,
  contentGenerationPeriodKey,
  createDatabaseClient,
  productParsePeriodKey,
  type DatabaseClient,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { createLogger } from '@aivoya/observability'
import type { ObjectStorageProvider, StoredObject } from '@aivoya/provider-sdk'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'

const OBJECT_STORAGE_PROVIDER = Symbol.for('aivoya.object-storage-provider')
const pdfBytes = new TextEncoder().encode('%PDF-1.7\nphase-one-security\n')
type RoleName = 'tenant_admin' | 'sales' | 'reviewer'
type Identity = Readonly<{
  tenantId: string
  actorId: string
  cookie: string
  role: RoleName
}>
type TenantFixture = Readonly<{
  tenantId: string
  admin: Identity
  sales: Identity
  reviewer: Identity
  domain: Awaited<ReturnType<typeof seedDomain>>
}>
type HttpMethod = 'get' | 'post' | 'patch' | 'delete'

class StorageFake implements ObjectStorageProvider {
  readonly objects = new Map<string, Uint8Array>()
  readonly downloads: Array<{ tenantId: string; key: string }> = []

  async createMultipart(input: { key: string }) {
    this.objects.set(input.key, pdfBytes)
    return { key: input.key, uploadId: `provider-${randomUUID()}` }
  }
  async signPart(input: { key: string; partNumber: number; expiresInSeconds: number }) {
    return {
      url: `https://signed.invalid/part/${input.partNumber}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000),
    }
  }
  async completeMultipart(input: { key: string }) { return this.stored(input.key) }
  async abortMultipart(input: { key: string }) { this.objects.delete(input.key) }
  async headObject(input: { key: string }) { return this.stored(input.key) }
  async getObject(input: { key: string }) {
    const bytes = this.objects.get(input.key) ?? pdfBytes
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })
  }
  async signDownload(input: { key: string }, context: { tenantId: string }) {
    this.downloads.push({ tenantId: context.tenantId, key: input.key })
    return {
      url: `https://signed.invalid/download/${encodeURIComponent(input.key)}`,
      expiresAt: new Date(Date.now() + 600_000),
    }
  }
  async deleteObject(input: { key: string }) { this.objects.delete(input.key) }

  private stored(key: string): StoredObject {
    const bytes = this.objects.get(key) ?? pdfBytes
    return {
      key,
      size: BigInt(bytes.length),
      etag: 'phase-one-etag',
      contentType: 'application/pdf',
      lastModified: new Date(),
      metadata: {},
    }
  }
}

describe('phase one cross-tenant and permission matrix', () => {
  const storage = new StorageFake()
  let app: INestApplication
  let db: DatabaseClient
  let tenantA: TenantFixture
  let tenantB: TenantFixture

  beforeAll(async () => {
    db = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const module = await Test.createTestingModule({ imports: [AppModule.register(config(), createLogger({
      service: 'phase-one-security',
      environment: 'test',
      version: '0.0.0',
      level: 'silent',
    }))] })
      .overrideProvider(OBJECT_STORAGE_PROVIDER)
      .useValue(storage)
      .compile()
    app = module.createNestApplication()
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
    await seedPermissionDictionary(db)
    tenantA = await seedTenant('a')
    tenantB = await seedTenant('b')
  })

  afterAll(async () => {
    await app?.close()
    await db?.$disconnect()
  })

  it('allows tenant admin, sales, and reviewer to read only their tenant lists and details', async () => {
    const readers = [tenantA.admin, tenantA.sales, tenantA.reviewer]
    for (const identity of readers) {
      await get(identity, '/api/v1/products?limit=100').expect(200)
        .expect(({ body }) => expect(ids(body.items)).toContain(tenantA.domain.productId))
        .expect(({ body }) => expect(ids(body.items)).not.toContain(tenantB.domain.productId))
      await get(identity, `/api/v1/products/${tenantA.domain.productId}`).expect(200)
      await get(identity, `/api/v1/products/${tenantA.domain.productId}/files?limit=100`).expect(200)
      await get(identity, `/api/v1/products/${tenantA.domain.productId}/parse-jobs?limit=100`).expect(200)
      await get(identity, `/api/v1/products/${tenantA.domain.productId}/knowledge?limit=100`).expect(200)
      await get(identity, `/api/v1/knowledge/${tenantA.domain.factEntryId}`).expect(200)
      await get(identity, `/api/v1/knowledge/${tenantA.domain.factEntryId}/versions?limit=100`).expect(200)
      await get(identity, '/api/v1/asset-folders?limit=100').expect(200)
        .expect(({ body }) => expect(ids(body.items)).not.toContain(tenantB.domain.folderId))
      await get(identity, '/api/v1/assets?limit=100').expect(200)
        .expect(({ body }) => expect(ids(body.items)).not.toContain(tenantB.domain.assetId))
      await get(identity, `/api/v1/assets/${tenantA.domain.assetId}`).expect(200)
      await get(identity, `/api/v1/assets/${tenantA.domain.assetId}/versions?limit=100`).expect(200)
      await get(identity, `/api/v1/jobs/${tenantA.domain.jobId}`).expect(200)
    }
    await get(tenantA.admin, `/api/v1/uploads/${tenantA.domain.uploadId}`).expect(200)
    await get(tenantA.sales, `/api/v1/uploads/${tenantA.domain.uploadId}`).expect(200)
    await get(tenantA.admin, `/api/v1/assets/${tenantA.domain.binaryAssetId}/download`).expect(200)
    await http(tenantA.admin, 'post', '/api/v1/products', {
      name: 'Admin-created product',
    }, 'admin-allowed-product').expect(201)
  })

  it('allows sales to execute every phase-one command and persists durable domain and quota effects', async () => {
    const sales = tenantA.sales
    const createdUpload = await http(sales, 'post', '/api/v1/uploads', {
      originalName: 'allowed.pdf',
      declaredMimeType: 'application/pdf',
      size: String(pdfBytes.length),
    }, 'allowed-upload').expect(201)
    await http(sales, 'post', `/api/v1/uploads/${createdUpload.body.uploadId}/parts`, {
      partNumbers: [1],
    }).expect(200)
    await http(sales, 'post', `/api/v1/uploads/${createdUpload.body.uploadId}/complete`, {
      parts: [{ partNumber: 1, etag: 'etag' }],
    }, 'allowed-complete').expect(200)
    await get(sales, `/api/v1/uploads/${createdUpload.body.uploadId}`).expect(200)

    const abortedUpload = await http(sales, 'post', '/api/v1/uploads', {
      originalName: 'abort.pdf',
      declaredMimeType: 'application/pdf',
      size: String(pdfBytes.length),
    }, 'allowed-abort-source').expect(201)
    await http(sales, 'delete', `/api/v1/uploads/${abortedUpload.body.uploadId}`, undefined, 'allowed-abort')
      .expect(204)

    const createdProduct = await http(sales, 'post', '/api/v1/products', {
      name: 'Sales-created product',
    }, 'allowed-product-create').expect(201)
    const updatedProduct = await http(sales, 'patch', `/api/v1/products/${createdProduct.body.id}`, {
      version: 1,
      name: 'Sales-updated product',
    }, 'allowed-product-update').expect(200)
    await http(sales, 'delete', `/api/v1/products/${createdProduct.body.id}`, undefined, 'allowed-product-archive')
      .expect(200)
    expect(updatedProduct.body.version).toBe(2)

    const attached = await http(sales, 'post', `/api/v1/products/${tenantA.domain.productId}/files`, {
      uploadId: createdUpload.body.uploadId,
    }, 'allowed-product-attach').expect(201)
    const parse = await http(
      sales,
      'post',
      `/api/v1/products/${tenantA.domain.productId}/files/${attached.body.id}/parse`,
      undefined,
      'allowed-product-parse',
    ).expect(202)

    const revised = await http(sales, 'patch', `/api/v1/knowledge/${tenantA.domain.factEntryId}`, {
      version: 1,
      title: 'Revised fact',
      body: 'Revised evidence-backed fact.',
      evidenceIds: [tenantA.domain.factEvidenceId],
    }, 'allowed-knowledge-revise').expect(200)
    const doubted = await http(sales, 'post', `/api/v1/knowledge/${tenantA.domain.factEntryId}/doubt`, {
      version: revised.body.version,
    }, 'allowed-knowledge-doubt').expect(200)
    const deleted = await http(sales, 'delete', `/api/v1/knowledge/${tenantA.domain.factEntryId}`, {
      version: doubted.body.version,
    }, 'allowed-knowledge-delete').expect(200)
    const restored = await http(sales, 'post', `/api/v1/knowledge/${tenantA.domain.factEntryId}/restore`, {
      version: deleted.body.version,
    }, 'allowed-knowledge-restore').expect(200)
    await http(sales, 'post', `/api/v1/knowledge/${tenantA.domain.factEntryId}/rollback`, {
      version: restored.body.version,
      targetVersionId: tenantA.domain.factVersionId,
    }, 'allowed-knowledge-rollback').expect(200)

    const folder = await http(sales, 'post', '/api/v1/asset-folders', {
      name: 'Sales folder',
      parentId: null,
    }, 'allowed-folder-create').expect(201)
    const updatedFolder = await http(sales, 'patch', `/api/v1/asset-folders/${folder.body.id}`, {
      version: folder.body.version,
      name: 'Sales folder updated',
    }, 'allowed-folder-update').expect(200)
    await http(sales, 'delete', `/api/v1/asset-folders/${folder.body.id}`, {
      version: updatedFolder.body.version,
    }, 'allowed-folder-archive').expect(200)

    const asset = await http(sales, 'post', '/api/v1/assets', {
      kind: 'COPY',
      productId: tenantA.domain.productId,
      title: 'Sales copy',
      body: 'Sales-created body.',
      language: 'en',
      channel: 'EMAIL',
      market: 'US',
      targetRole: 'Buyer',
    }, 'allowed-asset-create').expect(201)
    const updatedAsset = await http(sales, 'patch', `/api/v1/assets/${asset.body.id}`, {
      version: asset.body.version,
      title: 'Sales copy revised',
      body: 'Sales-revised body.',
    }, 'allowed-asset-update').expect(200)
    const approvedAsset = await http(sales, 'post', `/api/v1/assets/${asset.body.id}/approve`, {
      version: updatedAsset.body.version,
    }, 'allowed-asset-approve').expect(200)
    await get(sales, `/api/v1/assets/${tenantA.domain.binaryAssetId}/download`).expect(200)
    await http(sales, 'delete', `/api/v1/assets/${asset.body.id}`, {
      version: approvedAsset.body.version,
    }, 'allowed-asset-archive').expect(200)

    const generated = await http(sales, 'post', '/api/v1/content/generate-text', generationBody(
      tenantA.domain.productId,
      tenantA.domain.folderId,
    ), 'allowed-generation').expect(202)
    await get(sales, `/api/v1/jobs/${generated.body.jobId}`).expect(200)

    const [jobs, parseJobs, generations, ledgers, buckets, outbox, audits] = await Promise.all([
      db.backgroundJob.findMany({ where: { tenantId: tenantA.tenantId, id: { in: [parse.body.jobId, generated.body.jobId] } } }),
      db.parseJob.count({ where: { tenantId: tenantA.tenantId, backgroundJobId: parse.body.jobId } }),
      db.generationRecord.count({ where: { tenantId: tenantA.tenantId, backgroundJobId: generated.body.jobId } }),
      db.usageLedger.findMany({
        where: { tenantId: tenantA.tenantId, operationKey: { in: [
          `job:${parse.body.jobId}:g0:reserve`,
          `job:${generated.body.jobId}:g0:reserve`,
        ] } },
      }),
      db.quotaBucket.findMany({
        where: {
          tenantId: tenantA.tenantId,
          entitlementKey: { in: [PRODUCT_PARSE_ENTITLEMENT_KEY, CONTENT_GENERATION_ENTITLEMENT_KEY] },
        },
      }),
      db.outboxEvent.count({ where: { tenantId: tenantA.tenantId, backgroundJobId: { in: [parse.body.jobId, generated.body.jobId] } } }),
      db.auditEvent.findMany({
        where: {
          tenantId: tenantA.tenantId,
          action: { in: ['PRODUCT_PARSE_ACCEPTED', 'CONTENT_GENERATION_ACCEPTED'] },
        },
      }),
    ])
    expect(jobs).toHaveLength(2)
    expect(parseJobs).toBe(1)
    expect(generations).toBe(1)
    expect(ledgers).toHaveLength(2)
    expect(buckets.map(({ reservedValue }) => reservedValue)).toEqual([1n, 1n])
    expect(outbox).toBe(2)
    expect(audits).toHaveLength(2)
  })

  it('denies every phase-one manage and download route to reviewer before business access', async () => {
    const reviewer = tenantA.reviewer
    const d = tenantA.domain
    const before = await durableState()
    expect(before).toHaveProperty(`tenants.${tenantA.tenantId}.rows.products`)
    expect(before).toHaveProperty(`tenants.${tenantB.tenantId}.rows.products`)
    expect(before).toHaveProperty(`tenants.${tenantA.tenantId}.quotaBuckets`)
    expect(before).toHaveProperty(`tenants.${tenantB.tenantId}.outbox`)
    const denied: Array<{
      method: HttpMethod
      path: string
      body?: unknown
    }> = [
      { method: 'post', path: '/api/v1/products', body: { name: 'Denied' } },
      { method: 'patch', path: `/api/v1/products/${d.productId}`, body: { version: 1, name: 'Denied' } },
      { method: 'delete', path: `/api/v1/products/${d.productId}` },
      { method: 'post', path: `/api/v1/products/${d.productId}/files`, body: { uploadId: d.uploadId } },
      { method: 'post', path: `/api/v1/products/${d.productId}/files/${d.productFileId}/parse` },
      { method: 'post', path: '/api/v1/uploads', body: {
        originalName: 'denied.pdf', declaredMimeType: 'application/pdf', size: '1',
      } },
      { method: 'post', path: `/api/v1/uploads/${d.uploadId}/parts`, body: { partNumbers: [1] } },
      { method: 'post', path: `/api/v1/uploads/${d.uploadId}/complete`, body: {
        parts: [{ partNumber: 1, etag: 'etag' }],
      } },
      { method: 'delete', path: `/api/v1/uploads/${d.uploadId}` },
      { method: 'get', path: `/api/v1/uploads/${d.uploadId}` },
      { method: 'patch', path: `/api/v1/knowledge/${d.factEntryId}`, body: {
        version: 1, title: 'Denied', body: 'Denied', evidenceIds: [],
      } },
      { method: 'post', path: `/api/v1/knowledge/${d.factEntryId}/doubt`, body: { version: 1 } },
      { method: 'delete', path: `/api/v1/knowledge/${d.factEntryId}`, body: { version: 1 } },
      { method: 'post', path: `/api/v1/knowledge/${d.factEntryId}/restore`, body: { version: 1 } },
      { method: 'post', path: `/api/v1/knowledge/${d.factEntryId}/rollback`, body: {
        version: 1, targetVersionId: d.factVersionId,
      } },
      { method: 'post', path: '/api/v1/asset-folders', body: { name: 'Denied', parentId: null } },
      { method: 'patch', path: `/api/v1/asset-folders/${d.folderId}`, body: { version: 1, name: 'Denied' } },
      { method: 'delete', path: `/api/v1/asset-folders/${d.folderId}`, body: { version: 1 } },
      { method: 'post', path: '/api/v1/assets', body: { kind: 'COPY', title: 'Denied', body: 'Denied' } },
      { method: 'patch', path: `/api/v1/assets/${d.assetId}`, body: { version: 1, title: 'Denied' } },
      { method: 'delete', path: `/api/v1/assets/${d.assetId}`, body: { version: 1 } },
      { method: 'post', path: `/api/v1/assets/${d.assetId}/approve`, body: { version: 1 } },
      { method: 'get', path: `/api/v1/assets/${d.binaryAssetId}/download` },
      { method: 'post', path: '/api/v1/content/generate-text', body: generationBody(d.productId, d.folderId) },
    ]
    for (const [index, route] of denied.entries()) {
      await http(reviewer, route.method, route.path, route.body, `reviewer-denied-${index}`)
        .expect(403)
        .expect(({ body }) => expect(body).toMatchObject({ code: 'PERMISSION_DENIED' }))
    }
    await expect(durableState()).resolves.toEqual(before)
  })

  it('returns 404 and no side effects for every foreign detail, command, download, and job route', async () => {
    const outsider = tenantA.sales
    const own = tenantA.domain
    const foreign = tenantB.domain
    const callsBefore = storage.downloads.length
    const before = await durableState()
    const foreignRoutes: Array<{ method: HttpMethod; path: string; body?: unknown }> = [
      { method: 'get', path: `/api/v1/products/${foreign.productId}` },
      { method: 'get', path: `/api/v1/products/${foreign.productId}/files?limit=100` },
      { method: 'get', path: `/api/v1/products/${foreign.productId}/parse-jobs?limit=100` },
      { method: 'patch', path: `/api/v1/products/${foreign.productId}`, body: { version: 1, name: 'Hidden' } },
      { method: 'delete', path: `/api/v1/products/${foreign.productId}` },
      { method: 'post', path: `/api/v1/products/${foreign.productId}/files`, body: { uploadId: own.uploadId } },
      { method: 'post', path: `/api/v1/products/${foreign.productId}/files/${foreign.productFileId}/parse` },
      { method: 'get', path: `/api/v1/uploads/${foreign.uploadId}` },
      { method: 'post', path: `/api/v1/uploads/${foreign.uploadId}/parts`, body: { partNumbers: [1] } },
      { method: 'post', path: `/api/v1/uploads/${foreign.uploadId}/complete`, body: {
        parts: [{ partNumber: 1, etag: 'etag' }],
      } },
      { method: 'delete', path: `/api/v1/uploads/${foreign.uploadId}` },
      { method: 'get', path: `/api/v1/products/${foreign.productId}/knowledge?limit=100` },
      { method: 'get', path: `/api/v1/knowledge/${foreign.factEntryId}` },
      { method: 'get', path: `/api/v1/knowledge/${foreign.factEntryId}/versions?limit=100` },
      { method: 'patch', path: `/api/v1/knowledge/${foreign.factEntryId}`, body: {
        version: 1, title: 'Hidden', body: 'Hidden', evidenceIds: [],
      } },
      { method: 'post', path: `/api/v1/knowledge/${foreign.factEntryId}/doubt`, body: { version: 1 } },
      { method: 'delete', path: `/api/v1/knowledge/${foreign.factEntryId}`, body: { version: 1 } },
      { method: 'post', path: `/api/v1/knowledge/${foreign.factEntryId}/restore`, body: { version: 1 } },
      { method: 'post', path: `/api/v1/knowledge/${foreign.factEntryId}/rollback`, body: {
        version: 1, targetVersionId: foreign.factVersionId,
      } },
      { method: 'patch', path: `/api/v1/asset-folders/${foreign.folderId}`, body: { version: 1, name: 'Hidden' } },
      { method: 'delete', path: `/api/v1/asset-folders/${foreign.folderId}`, body: { version: 1 } },
      { method: 'post', path: '/api/v1/assets', body: {
        kind: 'COPY', folderId: foreign.folderId, productId: own.productId, title: 'Hidden', body: 'Hidden',
      } },
      { method: 'get', path: `/api/v1/assets/${foreign.assetId}` },
      { method: 'get', path: `/api/v1/assets/${foreign.assetId}/versions?limit=100` },
      { method: 'patch', path: `/api/v1/assets/${foreign.assetId}`, body: { version: 1, title: 'Hidden' } },
      { method: 'delete', path: `/api/v1/assets/${foreign.assetId}`, body: { version: 1 } },
      { method: 'post', path: `/api/v1/assets/${foreign.assetId}/approve`, body: { version: 1 } },
      { method: 'get', path: `/api/v1/assets/${foreign.binaryAssetId}/download` },
      { method: 'post', path: '/api/v1/content/generate-text', body: generationBody(foreign.productId, foreign.folderId) },
      { method: 'get', path: `/api/v1/jobs/${foreign.jobId}` },
    ]
    for (const [index, route] of foreignRoutes.entries()) {
      await http(outsider, route.method, route.path, route.body, `foreign-${index}`)
        .expect(404)
    }
    await get(outsider, '/api/v1/asset-folders?limit=100').expect(200)
      .expect(({ body }) => expect(ids(body.items)).not.toContain(foreign.folderId))
    await get(outsider, '/api/v1/assets?limit=100').expect(200)
      .expect(({ body }) => expect(ids(body.items)).not.toContain(foreign.assetId))
    expect(storage.downloads).toHaveLength(callsBefore)
    await expect(durableState()).resolves.toEqual(before)
  })

  function get(identity: Identity, path: string) {
    return request(app.getHttpServer()).get(path).set('Cookie', identity.cookie)
  }

  function http(identity: Identity, method: HttpMethod, path: string, body?: unknown, key?: string) {
    const call = request(app.getHttpServer())[method](path).set('Cookie', identity.cookie)
    if (key) call.set('Idempotency-Key', key)
    if (body !== undefined) call.send(body)
    return call
  }

  async function durableState() {
    const tenantIds = [tenantA.tenantId, tenantB.tenantId]
    const snapshots = await Promise.all(tenantIds.map(snapshotTenant))
    return normalizeSnapshot({
      tenants: Object.fromEntries(snapshots.map((snapshot, index) => [tenantIds[index], snapshot])),
    })
  }

  async function snapshotTenant(tenantId: string) {
    const where = { tenantId }
    const [
      products,
      uploads,
      productFiles,
      knowledge,
      folders,
      assets,
      backgroundJobs,
      generations,
      quotaBuckets,
      quotaLedger,
      audit,
      outbox,
      counts,
    ] = await Promise.all([
      db.product.findMany({ where, orderBy: { id: 'asc' } }),
      db.fileUpload.findMany({ where, orderBy: { id: 'asc' } }),
      db.productFile.findMany({ where, orderBy: { id: 'asc' } }),
      db.knowledgeEntry.findMany({ where, orderBy: { id: 'asc' } }),
      db.assetFolder.findMany({ where, orderBy: { id: 'asc' } }),
      db.contentAsset.findMany({ where, orderBy: { id: 'asc' } }),
      db.backgroundJob.findMany({ where, orderBy: { id: 'asc' } }),
      db.generationRecord.findMany({ where, orderBy: { id: 'asc' } }),
      db.quotaBucket.findMany({
        where,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          entitlementKey: true,
          periodKey: true,
          limitValue: true,
          reservedValue: true,
          usedValue: true,
          updatedAt: true,
        },
      }),
      db.usageLedger.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      db.auditEvent.findMany({ where, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] }),
      db.outboxEvent.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      Promise.all([
        db.product.count({ where }),
        db.fileUpload.count({ where }),
        db.productFile.count({ where }),
        db.parseJob.count({ where }),
        db.knowledgeEntry.count({ where }),
        db.knowledgeVersion.count({ where }),
        db.knowledgeEvidence.count({ where }),
        db.brandProfile.count({ where }),
        db.brandProfileVersion.count({ where }),
        db.assetFolder.count({ where }),
        db.contentAsset.count({ where }),
        db.contentAssetVersion.count({ where }),
        db.backgroundJob.count({ where }),
        db.generationRecord.count({ where }),
        db.generationInput.count({ where }),
        db.quotaBucket.count({ where }),
        db.usageLedger.count({ where }),
        db.auditEvent.count({ where }),
        db.outboxEvent.count({ where }),
      ]),
    ])
    return {
      rows: {
        products,
        uploads,
        productFiles,
        knowledge,
        folders,
        assets,
        backgroundJobs,
        generations,
      },
      counts: {
        products: counts[0],
        uploads: counts[1],
        productFiles: counts[2],
        parseJobs: counts[3],
        knowledgeEntries: counts[4],
        knowledgeVersions: counts[5],
        knowledgeEvidence: counts[6],
        brandProfiles: counts[7],
        brandProfileVersions: counts[8],
        folders: counts[9],
        assets: counts[10],
        assetVersions: counts[11],
        backgroundJobs: counts[12],
        generations: counts[13],
        generationInputs: counts[14],
        quotaBuckets: counts[15],
        quotaLedger: counts[16],
        audit: counts[17],
        outbox: counts[18],
      },
      quotaBuckets,
      quotaLedger,
      audit,
      outbox,
    }
  }

  async function seedTenant(label: string): Promise<TenantFixture> {
    const suffix = randomUUID()
    const creator = await db.user.create({
      data: {
        emailNormalized: `phase-one-${label}-creator-${suffix}@aivoya.local`,
        displayName: `Tenant ${label} creator`,
      },
    })
    const tenant = await db.tenant.create({
      data: {
        slug: `phase-one-security-${label}-${suffix}`,
        name: `Phase One Security ${label}`,
        createdById: creator.id,
      },
    })
    const [tenantAdmin, sales, reviewer] = await Promise.all([
      seedIdentity(tenant.id, 'tenant_admin', [...PERMISSION_KEYS]),
      seedIdentity(tenant.id, 'sales', [
        'tenant.read',
        'product.read',
        'product.manage',
        'content.read',
        'content.manage',
        'job.create',
        'job.read',
      ]),
      seedIdentity(tenant.id, 'reviewer', [
        'product.read',
        'content.read',
        'job.read',
      ]),
    ])
    const domain = await seedDomain(db, tenant.id, tenantAdmin.actorId, label)
    return { tenantId: tenant.id, admin: tenantAdmin, sales, reviewer, domain }
  }

  async function seedIdentity(
    tenantId: string,
    role: RoleName,
    permissions: readonly PermissionKey[],
  ): Promise<Identity> {
    const suffix = randomUUID()
    const user = await db.user.create({
      data: {
        emailNormalized: `phase-one-${role}-${suffix}@aivoya.local`,
        displayName: role,
      },
    })
    const membership = await db.membership.create({ data: { tenantId, userId: user.id } })
    const roleRow = await db.role.create({
      data: {
        tenantId,
        key: role,
        name: role,
      },
    })
    await db.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({
        tenantId,
        roleId: roleRow.id,
        permissionKey,
      })),
    })
    await db.membershipRole.create({
      data: {
        tenantId,
        membershipId: membership.id,
        roleId: roleRow.id,
      },
    })
    const session = await app.get(SessionService).issue({
      userId: user.id,
      tenantId,
      membershipId: membership.id,
      remember: false,
    })
    return {
      tenantId,
      actorId: user.id,
      cookie: `aivoya_session=${session.token}`,
      role,
    }
  }
})

function ids(items: Array<{ id: string }>): string[] {
  return items.map(({ id }) => id)
}

function generationBody(productId: string, folderId: string) {
  return {
    productId,
    purpose: 'EMAIL',
    channel: 'EMAIL',
    market: 'US',
    language: 'en',
    targetRole: 'Buyer',
    tone: 'Professional',
    folderId,
  }
}

async function seedPermissionDictionary(db: DatabaseClient): Promise<void> {
  for (const key of PERMISSION_KEYS) {
    await db.permission.upsert({
      where: { key },
      update: {},
      create: { key, description: key },
    })
  }
}

async function seedDomain(db: DatabaseClient, tenantId: string, actorId: string, label: string) {
  const suffix = randomUUID()
  await db.entitlementDefinition.upsert({
    where: { key: PRODUCT_PARSE_ENTITLEMENT_KEY },
    update: {},
    create: {
      key: PRODUCT_PARSE_ENTITLEMENT_KEY,
      kind: 'QUOTA',
      description: 'Product parse',
      unit: 'parse',
    },
  })
  await db.entitlementDefinition.upsert({
    where: { key: CONTENT_GENERATION_ENTITLEMENT_KEY },
    update: {},
    create: {
      key: CONTENT_GENERATION_ENTITLEMENT_KEY,
      kind: 'QUOTA',
      description: 'Content generation',
      unit: 'generation',
    },
  })
  const plan = await db.plan.create({
    data: {
      key: `phase-one-security-${label}-${suffix}`,
      version: 1,
      name: `Phase One Security ${label}`,
    },
  })
  await db.planEntitlement.createMany({
    data: [
      {
        planId: plan.id,
        planVersion: 1,
        entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
        limitValue: 100n,
      },
      {
        planId: plan.id,
        planVersion: 1,
        entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
        limitValue: 100n,
      },
    ],
  })
  await db.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
  const subscription = await db.tenantSubscription.create({
    data: {
      tenantId,
      planId: plan.id,
      planVersion: 1,
      startsAt: new Date(0),
    },
  })
  await db.quotaBucket.createMany({
    data: [
      {
        tenantId,
        subscriptionId: subscription.id,
        entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
        periodKey: productParsePeriodKey(),
        limitValue: 100n,
      },
      {
        tenantId,
        subscriptionId: subscription.id,
        entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
        periodKey: contentGenerationPeriodKey(),
        limitValue: 100n,
      },
    ],
  })
  const product = await db.product.create({
    data: {
      tenantId,
      name: `Security product ${label}`,
      createdById: actorId,
      updatedById: actorId,
    },
  })
  const upload = await db.fileUpload.create({
    data: {
      tenantId,
      providerKey: 'test',
      providerUploadId: `provider-${suffix}`,
      objectKey: `tenants/${tenantId}/uploads/${suffix}/source.pdf`,
      originalName: 'source.pdf',
      declaredMimeType: 'application/pdf',
      declaredSize: BigInt(pdfBytes.length),
      detectedMimeType: 'application/pdf',
      verifiedSize: BigInt(pdfBytes.length),
      sha256: 'a'.repeat(64),
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date(Date.now() + 60_000),
      completedAt: new Date(),
      createdById: actorId,
    },
  })
  const productFile = await db.productFile.create({
    data: {
      tenantId,
      productId: product.id,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: upload.detectedMimeType!,
      size: upload.verifiedSize!,
      sha256: upload.sha256!,
      kind: 'DOCUMENT',
      createdById: actorId,
    },
  })
  const job = await db.backgroundJob.create({
    data: {
      tenantId,
      type: 'product.parse.v1',
      businessKey: `security-job:${suffix}`,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { parseJobId: randomUUID() },
      maxAttempts: 5,
    },
  })
  await db.parseJob.create({
    data: {
      tenantId,
      productId: product.id,
      productFileId: productFile.id,
      backgroundJobId: job.id,
      pipelineVersion: 'seed',
      requestedById: actorId,
    },
  })
  async function knowledge(dimension: 'FACTS' | 'BENEFITS') {
    const entry = await db.knowledgeEntry.create({
      data: {
        tenantId,
        productId: product.id,
        dimension,
        currentVersionNumber: 1,
        createdById: actorId,
        updatedById: actorId,
      },
    })
    const version = await db.knowledgeVersion.create({
      data: {
        tenantId,
        entryId: entry.id,
        versionNumber: 1,
        title: `${dimension} ${label}`,
        body: `${dimension} evidence ${label}`,
        confidence: 90,
        origin: 'HUMAN_REVISED',
        createdById: actorId,
      },
    })
    const evidence = await db.knowledgeEvidence.create({
      data: {
        tenantId,
        knowledgeVersionId: version.id,
        productFileId: productFile.id,
        locatorType: 'PAGE',
        pageNumber: 1,
        excerpt: `${dimension} source`,
        excerptSha256: dimension === 'FACTS' ? 'b'.repeat(64) : 'c'.repeat(64),
        confidence: 90,
      },
    })
    return { entry, version, evidence }
  }
  const fact = await knowledge('FACTS')
  await knowledge('FACTS')
  await knowledge('BENEFITS')
  const folder = await db.assetFolder.create({
    data: {
      tenantId,
      name: `Security folder ${label}`,
      normalizedName: `security folder ${label}`,
      createdById: actorId,
      updatedById: actorId,
    },
  })
  const asset = await db.contentAsset.create({
    data: {
      tenantId,
      folderId: folder.id,
      productId: product.id,
      kind: 'COPY',
      currentVersionNumber: 1,
      createdById: actorId,
      updatedById: actorId,
    },
  })
  await db.contentAssetVersion.create({
    data: {
      tenantId,
      assetId: asset.id,
      versionNumber: 1,
      title: `Security copy ${label}`,
      body: `Security copy body ${label}`,
      language: 'en',
      channel: 'EMAIL',
      market: 'US',
      targetRole: 'Buyer',
      createdById: actorId,
    },
  })
  const binaryAsset = await db.contentAsset.create({
    data: {
      tenantId,
      folderId: folder.id,
      productId: product.id,
      kind: 'DOCUMENT',
      currentVersionNumber: 1,
      createdById: actorId,
      updatedById: actorId,
    },
  })
  const binaryKey = `tenants/${tenantId}/assets/${binaryAsset.id}/document.pdf`
  await db.contentAssetVersion.create({
    data: {
      tenantId,
      assetId: binaryAsset.id,
      versionNumber: 1,
      title: `Security document ${label}`,
      objectKey: binaryKey,
      mimeType: 'application/pdf',
      size: BigInt(pdfBytes.length),
      sha256: 'd'.repeat(64),
      createdById: actorId,
    },
  })
  return {
    productId: product.id,
    uploadId: upload.id,
    productFileId: productFile.id,
    jobId: job.id,
    factEntryId: fact.entry.id,
    factVersionId: fact.version.id,
    factEvidenceId: fact.evidence.id,
    folderId: folder.id,
    assetId: asset.id,
    binaryAssetId: binaryAsset.id,
  }
}

function config() {
  return loadNodeConfig({
    NODE_ENV: 'test',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    WEB_ORIGIN: 'http://127.0.0.1:3344',
    LOG_LEVEL: 'error',
    PHASE_ONE_ENABLED: 'true',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'test-access',
    S3_SECRET_ACCESS_KEY: 'test-secret',
    S3_BUCKET: 'aivoya-test',
    S3_FORCE_PATH_STYLE: 'true',
  }, 'api')
}

function normalizeSnapshot(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(normalizeSnapshot)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, normalizeSnapshot(nested)]),
    )
  }
  return value
}
