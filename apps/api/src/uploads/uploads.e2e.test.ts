import { randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createDatabaseClient, type DatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type {
  ObjectStorageProvider,
  StoredObject,
} from '@aivoya/provider-sdk'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'

const OBJECT_STORAGE_PROVIDER = Symbol.for('aivoya.object-storage-provider')
const pdfBytes = new TextEncoder().encode('%PDF-1.7\nverified upload\n')

type Identity = Readonly<{ tenantId: string; cookie: string }>

class StorageFake implements ObjectStorageProvider {
  readonly objects = new Map<string, Uint8Array>()

  async createMultipart(input: { key: string }) {
    if (input.key.endsWith('/unavailable.pdf')) throw Object.assign(new Error('unavailable'), {
      name: 'StorageProviderError', code: 'STORAGE_UNAVAILABLE', retryable: true,
    })
    this.objects.set(input.key, pdfBytes)
    return { key: input.key, uploadId: `provider-${randomUUID()}` }
  }

  async signPart(input: { key: string; uploadId: string; partNumber: number; expiresInSeconds: number }) {
    return {
      url: `https://signed.invalid/upload/${encodeURIComponent(input.key)}?part=${input.partNumber}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000),
    }
  }

  async completeMultipart(input: { key: string }) { return this.stored(input.key) }
  async abortMultipart(input: { key: string }) { this.objects.delete(input.key) }
  async headObject(input: { key: string }) { return this.stored(input.key) }
  async getObject(input: { key: string }) {
    const bytes = this.objects.get(input.key)
    if (!bytes) throw new Error('missing fake object')
    return new ReadableStream<Uint8Array>({ start: (controller) => { controller.enqueue(bytes); controller.close() } })
  }
  async signDownload(input: { key: string; expiresInSeconds: number }) {
    return { url: `https://signed.invalid/download/${encodeURIComponent(input.key)}`, expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000) }
  }
  async deleteObject(input: { key: string }) { this.objects.delete(input.key) }

  private stored(key: string): StoredObject {
    const bytes = this.objects.get(key)
    if (!bytes) throw new Error('missing fake object')
    return {
      key, size: BigInt(bytes.length), etag: 'verified-etag', contentType: 'application/pdf',
      lastModified: new Date(), metadata: {},
    }
  }
}

describe('multipart uploads API', () => {
  let app: INestApplication
  let admin: DatabaseClient
  const storage = new StorageFake()

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const builder = Test.createTestingModule({ imports: [AppModule.register(config())] })
      .overrideProvider(OBJECT_STORAGE_PROVIDER)
      .useValue(storage)
    const module = await builder.compile()
    app = module.createNestApplication()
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

  it('creates, replays, signs bounded parts, completes, and returns a redacted view', async () => {
    const identity = await seedIdentity(['product.manage'])
    const body = {
      originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length),
    }
    const created = await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'create-manual-pdf')
      .send(body)
      .expect(201)
    expect(created.body).toMatchObject({
      uploadId: expect.any(String), partSize: expect.any(String), partCount: 1, expiresAt: expect.any(String),
    })
    expect(created.body).not.toHaveProperty('objectKey')
    expect(created.body).not.toHaveProperty('providerUploadId')

    await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'create-manual-pdf')
      .send(body)
      .expect('Idempotency-Replayed', 'true')
      .expect(201)
      .expect(created.body)

    await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/parts`)
      .set('Cookie', identity.cookie)
      .send({ partNumbers: [2] })
      .expect(400)
      .expect(({ body: error }) => expect(error).toMatchObject({ code: 'UPLOAD_PART_OUT_OF_RANGE' }))

    const signed = await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/parts`)
      .set('Cookie', identity.cookie)
      .send({ partNumbers: [1] })
      .expect(200)
    expect(signed.body.parts[0]).toMatchObject({ partNumber: 1, url: expect.stringMatching(/^https:\/\/signed\.invalid/) })

    await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/complete`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'complete-manual-pdf')
      .send({ parts: [{ partNumber: 1, etag: 'part-etag' }] })
      .expect(200)
      .expect(({ body: upload }) => expect(upload).toMatchObject({
        id: created.body.uploadId,
        status: 'COMPLETED',
        detectedMimeType: 'application/pdf',
        verifiedSize: String(pdfBytes.length),
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }))
    await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/complete`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'complete-manual-pdf')
      .send({ parts: [{ partNumber: 1, etag: 'part-etag' }] })
      .expect('Idempotency-Replayed', 'true')
      .expect(200)

    const view = await request(app.getHttpServer())
      .get(`/api/v1/uploads/${created.body.uploadId}`)
      .set('Cookie', identity.cookie)
      .expect(200)
    expect(view.body).not.toHaveProperty('objectKey')
    expect(view.body).not.toHaveProperty('providerUploadId')

    const persisted = await admin.fileUpload.findUniqueOrThrow({ where: { id: created.body.uploadId } })
    expect(persisted.objectKey).toMatch(new RegExp(`^tenants/${identity.tenantId}/uploads/${created.body.uploadId}/manual\\.pdf$`))
    expect(persisted.providerUploadId).toMatch(/^provider-/)

    const audits = await admin.auditEvent.findMany({ where: { tenantId: identity.tenantId } })
    expect(audits.map(({ before, after, metadata }) => JSON.stringify({ before, after, metadata }))).not.toEqual([])
    for (const audit of audits) {
      expect(JSON.stringify(audit)).not.toMatch(/objectKey|providerUploadId|signed\.invalid|provider-/i)
    }
  })

  it('enforces idempotency, permission, expiry, tenant isolation, and provider error mapping', async () => {
    const owner = await seedIdentity(['product.manage'])
    const denied = await seedIdentity([])
    const otherTenant = await seedIdentity(['product.manage'])
    await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', owner.cookie)
      .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length) })
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' }))
    await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', denied.cookie)
      .set('Idempotency-Key', 'denied')
      .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length) })
      .expect(403)

    const created = await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', owner.cookie)
      .set('Idempotency-Key', 'private-upload')
      .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length) })
      .expect(201)
    await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', owner.cookie)
      .set('Idempotency-Key', 'private-upload')
      .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length + 1) })
      .expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' }))
    await request(app.getHttpServer())
      .get(`/api/v1/uploads/${created.body.uploadId}`)
      .set('Cookie', otherTenant.cookie)
      .expect(404)
    await request(app.getHttpServer())
      .delete(`/api/v1/uploads/${created.body.uploadId}`)
      .set('Cookie', otherTenant.cookie)
      .set('Idempotency-Key', 'wrong-tenant-abort')
      .expect(404)

    await admin.fileUpload.update({ where: { id: created.body.uploadId }, data: { expiresAt: new Date(0) } })
    await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/parts`)
      .set('Cookie', owner.cookie)
      .send({ partNumbers: [1] })
      .expect(410)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'UPLOAD_EXPIRED' }))

    await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', owner.cookie)
      .set('Idempotency-Key', 'provider-unavailable')
      .send({ originalName: 'unavailable.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length) })
      .expect(503)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'STORAGE_UNAVAILABLE' }))
  })

  it('aborts an incomplete upload idempotently without returning storage internals', async () => {
    const identity = await seedIdentity(['product.manage'])
    const created = await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'abort-source')
      .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: String(pdfBytes.length) })
      .expect(201)

    await request(app.getHttpServer())
      .delete(`/api/v1/uploads/${created.body.uploadId}`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'abort-upload')
      .expect(204)
    await request(app.getHttpServer())
      .delete(`/api/v1/uploads/${created.body.uploadId}`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'abort-upload')
      .expect('Idempotency-Replayed', 'true')
      .expect(204)
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: created.body.uploadId } }))
      .resolves.toMatchObject({ status: 'ABORTED' })
  })

  it('quarantines a completed object when its verified hash differs from the declared hash', async () => {
    const identity = await seedIdentity(['product.manage'])
    const created = await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'hash-mismatch-source')
      .send({
        originalName: 'manual.pdf',
        declaredMimeType: 'application/pdf',
        size: String(pdfBytes.length),
        sha256: '0'.repeat(64),
      })
      .expect(201)

    await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/complete`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'hash-mismatch-complete')
      .send({ parts: [{ partNumber: 1, etag: 'part-etag' }] })
      .expect(422)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'FILE_HASH_MISMATCH' }))
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: created.body.uploadId } }))
      .resolves.toMatchObject({ status: 'ABORTED', declaredSha256: '0'.repeat(64) })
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

  async function seedIdentity(permissions: Array<'product.manage'>): Promise<Identity> {
    const suffix = randomUUID()
    const user = await admin.user.create({ data: { emailNormalized: `uploads-${suffix}@aivoya.local`, displayName: 'Uploads User' } })
    const tenant = await admin.tenant.create({ data: { slug: `uploads-${suffix}`, name: 'Uploads Tenant', createdById: user.id } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
    const role = await admin.role.create({ data: { tenantId: tenant.id, key: `uploads-${suffix}`, name: 'Uploads Role' } })
    await admin.permission.upsert({ where: { key: 'product.manage' }, update: {}, create: { key: 'product.manage', description: 'Manage products' } })
    if (permissions.length > 0) await admin.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })),
    })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })
    const issued = await app.get(SessionService).issue({ userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false })
    return { tenantId: tenant.id, cookie: `aivoya_session=${issued.token}` }
  }
})
