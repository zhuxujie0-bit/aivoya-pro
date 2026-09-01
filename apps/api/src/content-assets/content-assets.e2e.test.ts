import { randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createDatabaseClient, type DatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { ObjectStorageProvider, StoredObject } from '@aivoya/provider-sdk'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'
import { OBJECT_STORAGE_PROVIDER } from '../uploads/uploads.service.js'
import {
  CONTENT_ASSET_WORKFLOW_PORT,
  InMemoryContentAssetWorkflow,
} from './content-asset-workflow.port.js'

const pngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

type Permission = 'content.manage' | 'product.manage'
type Identity = Readonly<{ tenantId: string; actorId: string; cookie: string }>

class StorageFake implements ObjectStorageProvider {
  readonly objects = new Map<string, Uint8Array>()

  async createMultipart(input: { key: string }) {
    this.objects.set(input.key, pngBytes)
    return { key: input.key, uploadId: `provider-${randomUUID()}` }
  }

  async signPart(input: { key: string; partNumber: number; expiresInSeconds: number }) {
    return {
      url: `https://storage.invalid/${encodeURIComponent(input.key)}/part-${input.partNumber}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000),
    }
  }

  async completeMultipart(input: { key: string }) { return this.stored(input.key) }
  async abortMultipart(input: { key: string }) { this.objects.delete(input.key) }
  async headObject(input: { key: string }) { return this.stored(input.key) }
  async getObject(input: { key: string }) {
    const bytes = this.objects.get(input.key)
    if (!bytes) throw new Error('missing fake object')
    return new ReadableStream<Uint8Array>({
      start: (controller) => { controller.enqueue(bytes); controller.close() },
    })
  }
  async signDownload(input: { key: string; expiresInSeconds: number }) {
    return {
      url: `https://storage.invalid/download/${encodeURIComponent(input.key)}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000),
    }
  }
  async deleteObject(input: { key: string }) { this.objects.delete(input.key) }

  private stored(key: string): StoredObject {
    const bytes = this.objects.get(key)
    if (!bytes) throw new Error('missing fake object')
    return {
      key,
      size: BigInt(bytes.byteLength),
      etag: 'verified-etag',
      contentType: 'image/png',
      lastModified: new Date(),
      metadata: {},
    }
  }
}

describe('content asset AppModule permission and tenant boundaries', () => {
  let app: INestApplication
  let admin: DatabaseClient
  const storage = new StorageFake()
  const workflow = new InMemoryContentAssetWorkflow()

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const builder = Test.createTestingModule({ imports: [AppModule.register(config())] })
      .overrideProvider(OBJECT_STORAGE_PROVIDER).useValue(storage)
      .overrideProvider(CONTENT_ASSET_WORKFLOW_PORT).useValue(workflow)
    const module = await builder.compile()
    app = module.createNestApplication({ logger: false })
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    await admin?.$disconnect()
  })

  it('allows content.manage upload→job while denying unauthenticated and mismatched permissions', async () => {
    const contentOnly = await seedIdentity(['content.manage'])
    const productOnly = await seedIdentity(['product.manage'])

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'not-signed-in')
      .send(uploadRequest())
      .expect(401)
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Cookie', productOnly.cookie)
      .set('Idempotency-Key', 'wrong-permission')
      .send(uploadRequest())
      .expect(403)
    await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', contentOnly.cookie)
      .set('Idempotency-Key', 'generic-stays-protected')
      .send(uploadRequest())
      .expect(403)

    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Cookie', contentOnly.cookie)
      .set('Idempotency-Key', 'content-upload')
      .send(uploadRequest())
      .expect(201)
    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/uploads/${created.body.uploadId}/parts`)
      .set('Cookie', contentOnly.cookie)
      .send({ partNumbers: [1] })
      .expect(200)
    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/uploads/${created.body.uploadId}/complete`)
      .set('Cookie', contentOnly.cookie)
      .set('Idempotency-Key', 'content-upload-complete')
      .send({ parts: [{ partNumber: 1, etag: 'etag-1' }] })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ status: 'COMPLETED' }))

    const generationInput = await seedGenerationInput(contentOnly)
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('Cookie', contentOnly.cookie)
      .set('Idempotency-Key', 'content-workflow')
      .send({
        productId: generationInput.productId,
        sourceFileIds: [generationInput.sourceFileId],
        generationType: 'POSTER',
      })
      .expect(202)
  })

  it('hides a same-tenant GENERIC upload from every content-asset facade operation', async () => {
    const productUser = await seedIdentity(['product.manage'])
    const contentUser = await seedMember(productUser.tenantId, ['content.manage'], 'content-peer')
    const generic = await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', productUser.cookie)
      .set('Idempotency-Key', 'generic-upload-for-purpose-check')
      .send(uploadRequest())
      .expect(201)
    const path = `/api/v1/content-assets/uploads/${generic.body.uploadId}`

    await request(app.getHttpServer()).get(path)
      .set('Cookie', contentUser.cookie)
      .expect(404)
    await request(app.getHttpServer()).post(`${path}/parts`)
      .set('Cookie', contentUser.cookie)
      .send({ partNumbers: [1] })
      .expect(404)
    await request(app.getHttpServer()).post(`${path}/complete`)
      .set('Cookie', contentUser.cookie)
      .set('Idempotency-Key', 'cross-purpose-complete')
      .send({ parts: [{ partNumber: 1, etag: 'etag-1' }] })
      .expect(404)
    await request(app.getHttpServer()).delete(path)
      .set('Cookie', contentUser.cookie)
      .set('Idempotency-Key', 'cross-purpose-abort')
      .expect(404)
  })

  it('filters internal artifacts, permits five public outputs, and keeps jobs tenant isolated', async () => {
    const owner = await seedIdentity(['content.manage'])
    const outsider = await seedIdentity(['content.manage'])
    const generationInput = await seedGenerationInput(owner)
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('Cookie', owner.cookie)
      .set('Idempotency-Key', 'complete-output-fixture')
      .send({
        productId: generationInput.productId,
        sourceFileIds: [generationInput.sourceFileId],
        generationType: 'POSTER',
      })
      .expect(202)

    const ids = {
      image: '70000000-0000-4000-8000-000000000001',
      htmlZh: '70000000-0000-4000-8000-000000000002',
      htmlEn: '70000000-0000-4000-8000-000000000003',
      pdfZh: '70000000-0000-4000-8000-000000000004',
      pdfEn: '70000000-0000-4000-8000-000000000005',
      manifest: '70000000-0000-4000-8000-000000000006',
      evidence: '70000000-0000-4000-8000-000000000007',
      profile: '70000000-0000-4000-8000-000000000008',
    } as const
    workflow.complete(created.body.jobId, { artifacts: [
      artifact(ids.image, 'GENERATED_IMAGE', null, 'generated.png', 'image/png', pngBytes),
      artifact(ids.htmlZh, 'HTML', 'zh-CN', 'brochure-zh-CN.html', 'text/html; charset=utf-8', '<html>zh</html>'),
      artifact(ids.htmlEn, 'HTML', 'en-US', 'brochure-en-US.html', 'text/html; charset=utf-8', '<html>en</html>'),
      artifact(ids.pdfZh, 'PDF', 'zh-CN', 'brochure-zh-CN.pdf', 'application/pdf', '%PDF zh'),
      artifact(ids.pdfEn, 'PDF', 'en-US', 'brochure-en-US.pdf', 'application/pdf', '%PDF en'),
      artifact(ids.manifest, 'MANIFEST', null, 'manifest.json', 'application/json', '{}'),
      artifact(ids.evidence, 'EVIDENCE_BUNDLE', null, 'evidence.json', 'application/json', '{}'),
      artifact(ids.profile, 'PRODUCT_PROFILE', null, 'profile.json', 'application/json', '{}'),
    ] })

    const view = await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}`)
      .set('Cookie', owner.cookie)
      .expect(200)
    expect(view.body.artifacts).toHaveLength(5)
    expect(view.body.artifacts.map(({ kind }: { kind: string }) => kind).sort())
      .toEqual(['GENERATED_IMAGE', 'HTML', 'HTML', 'PDF', 'PDF'])
    expect(JSON.stringify(view.body)).not.toMatch(/MANIFEST|EVIDENCE_BUNDLE|PRODUCT_PROFILE|objectKey/u)

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/artifacts/${ids.pdfEn}/content`)
      .set('Cookie', owner.cookie)
      .expect('Content-Type', /application\/pdf/u)
      .expect(200)
      .expect(Buffer.from('%PDF en'))
    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/artifacts/${ids.manifest}/content`)
      .set('Cookie', owner.cookie)
      .expect(404)
    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}`)
      .set('Cookie', outsider.cookie)
      .expect(404)
  })

  function config(): NodeConfig {
    return loadNodeConfig({
      NODE_ENV: 'test', APP_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
      REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
      LOG_LEVEL: 'error', PHASE_ONE_ENABLED: 'true', S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1', S3_ACCESS_KEY_ID: 'test-access', S3_SECRET_ACCESS_KEY: 'test-secret',
      S3_BUCKET: 'aivoya-test', S3_FORCE_PATH_STYLE: 'true',
    }, 'api')
  }

  async function seedIdentity(permissions: Permission[]): Promise<Identity> {
    const suffix = randomUUID()
    const creator = await admin.user.create({ data: {
      emailNormalized: `content-assets-creator-${suffix}@aivoya.local`, displayName: 'Content Assets Creator',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `content-assets-${suffix}`, name: 'Content Assets Tenant', createdById: creator.id,
    } })
    return seedMember(tenant.id, permissions, suffix, creator.id)
  }

  async function seedMember(
    tenantId: string,
    permissions: Permission[],
    label: string,
    existingUserId?: string,
  ): Promise<Identity> {
    const suffix = randomUUID()
    const user = existingUserId
      ? await admin.user.findUniqueOrThrow({ where: { id: existingUserId } })
      : await admin.user.create({ data: {
          emailNormalized: `content-assets-${label}-${suffix}@aivoya.local`,
          displayName: 'Content Assets User',
        } })
    const membership = await admin.membership.create({ data: { tenantId, userId: user.id } })
    // Role.key is VarChar(64); label is itself a UUID on the seedIdentity path, so the
    // full `content-assets-<label>-<uuid>` form overflows. Uniqueness only has to hold
    // within the tenant, which a truncated pair already gives.
    const role = await admin.role.create({ data: {
      tenantId, key: `ca-${label.slice(0, 12)}-${suffix.slice(0, 12)}`, name: 'Content Assets Role',
    } })
    for (const permission of ['content.manage', 'product.manage'] as const) {
      await admin.permission.upsert({ where: { key: permission }, update: {}, create: {
        key: permission, description: permission,
      } })
    }
    if (permissions.length > 0) await admin.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({ tenantId, roleId: role.id, permissionKey })),
    })
    await admin.membershipRole.create({ data: {
      tenantId, membershipId: membership.id, roleId: role.id,
    } })
    const session = await app.get(SessionService).issue({
      userId: user.id, tenantId, membershipId: membership.id, remember: false,
    })
    return { tenantId, actorId: user.id, cookie: `aivoya_session=${session.token}` }
  }

  /**
   * POST /content-assets/generations validates Product → ProductFile → grounded
   * KnowledgeVersion (reached via KnowledgeEvidence) inside one transaction — see
   * production-content-asset-workflow.ts createJob. This suite overrides
   * CONTENT_ASSET_WORKFLOW_PORT with InMemoryContentAssetWorkflow (needed so
   * workflow.complete() can inject fake artifacts below without a real generation
   * pipeline), so that DB validation isn't exercised through these HTTP calls today.
   * The fixture still seeds a real, consistent chain rather than opaque UUIDs so the
   * request body matches the public contract regardless of which port is wired up.
   */
  async function seedGenerationInput(owner: Identity): Promise<{ productId: string; sourceFileId: string }> {
    const product = await admin.product.create({ data: {
      tenantId: owner.tenantId, name: `Content Asset Product ${randomUUID()}`, status: 'ACTIVE',
      createdById: owner.actorId, updatedById: owner.actorId,
    } })
    const upload = await admin.fileUpload.create({ data: {
      tenantId: owner.tenantId, purpose: 'CONTENT_ASSET_WORKFLOW', providerKey: 's3',
      providerUploadId: randomUUID(), objectKey: `tenants/${owner.tenantId}/uploads/${randomUUID()}/front.png`,
      originalName: 'front.png', declaredMimeType: 'image/png', declaredSize: BigInt(pngBytes.byteLength),
      detectedMimeType: 'image/png', verifiedSize: BigInt(pngBytes.byteLength), sha256: 'a'.repeat(64),
      status: 'COMPLETED', partSize: 5_242_880n, partCount: 1,
      expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: owner.actorId,
    } })
    const file = await admin.productFile.create({ data: {
      tenantId: owner.tenantId, productId: product.id, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: 'front.png', mimeType: 'image/png', size: BigInt(pngBytes.byteLength), sha256: 'a'.repeat(64),
      kind: 'IMAGE', status: 'PARSED', createdById: owner.actorId,
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId: owner.tenantId, productId: product.id, dimension: 'FACTS', status: 'ACTIVE',
      currentVersionNumber: 1, createdById: owner.actorId, updatedById: owner.actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId: owner.tenantId, entryId: entry.id, versionNumber: 1, title: 'Grounded fact',
      body: 'Fact grounded in the uploaded product image for content asset generation.',
      confidence: 90, origin: 'AI_EXTRACTED', createdById: owner.actorId,
    } })
    await admin.knowledgeEvidence.create({ data: {
      tenantId: owner.tenantId, knowledgeVersionId: version.id, productFileId: file.id,
      locatorType: 'WHOLE_FILE', excerpt: 'Product image evidence', excerptSha256: 'b'.repeat(64),
      confidence: 90,
    } })
    return { productId: product.id, sourceFileId: file.id }
  }
})

function uploadRequest() {
  return { originalName: 'front.png', declaredMimeType: 'image/png', size: String(pngBytes.byteLength) }
}

function artifact(
  artifactId: string,
  kind: 'GENERATED_IMAGE' | 'HTML' | 'PDF' | 'MANIFEST' | 'EVIDENCE_BUNDLE' | 'PRODUCT_PROFILE',
  locale: 'zh-CN' | 'en-US' | null,
  filename: string,
  mimeType: string,
  value: Uint8Array | string,
) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
  return { artifactId, kind, locale, filename, mimeType, byteSize: String(bytes.byteLength), bytes }
}
