import { randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import { createDatabaseClient, type DatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'

describe('products API', () => {
  let app: INestApplication
  let admin: DatabaseClient

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const module = await Test.createTestingModule({ imports: [AppModule.register(config())] }).compile()
    app = module.createNestApplication()
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
  })
  afterAll(async () => { await app?.close(); await admin?.$disconnect() })

  it('creates, replays, lists, updates optimistically, archives, and isolates tenants', async () => {
    const owner = await seedIdentity(['product.read', 'product.manage'])
    const reader = await seedIdentity(['product.read'])
    const other = await seedIdentity(['product.read', 'product.manage'])
    const created = await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'product-create-a')
      .send({ name: 'Precision Gear', description: 'Fineblanked gear' }).expect(201)
    expect(created.body).toMatchObject({ name: 'Precision Gear', status: 'ACTIVE', version: 1 })
    await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'product-create-a')
      .send({ name: 'Precision Gear', description: 'Fineblanked gear' })
      .expect('Idempotency-Replayed', 'true').expect(201).expect(created.body)
    await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', reader.cookie).set('Idempotency-Key', 'denied-create')
      .send({ name: 'Denied' }).expect(403)

    await request(app.getHttpServer()).get('/api/v1/products?limit=1')
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ items: [expect.objectContaining({ id: created.body.id })] }))
    await request(app.getHttpServer()).get(`/api/v1/products/${created.body.id}`)
      .set('Cookie', other.cookie).expect(404)
    await request(app.getHttpServer()).get(`/api/v1/products/${created.body.id}/parse-jobs`)
      .set('Cookie', owner.cookie).expect(200).expect('Cache-Control', 'no-store')
      .expect(({ body }) => expect(body).toMatchObject({ items: [], nextCursor: null }))
    await request(app.getHttpServer()).get('/api/v1/products/not-a-uuid')
      .set('Cookie', owner.cookie).expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))
    await request(app.getHttpServer()).patch(`/api/v1/products/${created.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'stale-update')
      .send({ version: 99, name: 'Stale' }).expect(409)
    const updated = await request(app.getHttpServer()).patch(`/api/v1/products/${created.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'valid-update')
      .send({ version: 1, name: 'Precision Gear V2' }).expect(200)
    expect(updated.body).toMatchObject({ name: 'Precision Gear V2', version: 2 })
    await request(app.getHttpServer()).delete(`/api/v1/products/${created.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'archive-product').expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ status: 'ARCHIVED', version: 3 }))
  })

  it('attaches a completed upload once and replays the same attachment', async () => {
    const owner = await seedIdentity(['product.read', 'product.manage'])
    const product = await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `product-${randomUUID()}`)
      .send({ name: 'Attachment Product' }).expect(201)
    const uploadId = await seedCompletedUpload(owner)
    const attached = await request(app.getHttpServer()).post(`/api/v1/products/${product.body.id}/files`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'attach-manual')
      .send({ uploadId }).expect(201)
    expect(attached.body).toMatchObject({ productId: product.body.id, originalName: 'manual.pdf', kind: 'DOCUMENT' })
    await request(app.getHttpServer()).post(`/api/v1/products/${product.body.id}/files`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'attach-manual')
      .send({ uploadId }).expect('Idempotency-Replayed', 'true').expect(201).expect(attached.body)
    await request(app.getHttpServer()).get(`/api/v1/products/${product.body.id}/files`)
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body.items).toHaveLength(1))

    const second = await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `product-${randomUUID()}`)
      .send({ name: 'Second Consumer' }).expect(201)
    await request(app.getHttpServer()).post(`/api/v1/products/${second.body.id}/files`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'second-consumer')
      .send({ uploadId }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'PRODUCT_FILE_ALREADY_CONSUMED' }))
  })

  it('soft-removes a product file once without deleting the upload and hides product or tenant mismatches', async () => {
    const owner = await seedIdentity(['product.read', 'product.manage'])
    const other = await seedIdentity(['product.read', 'product.manage'])
    const product = await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `product-${randomUUID()}`)
      .send({ name: 'Remove source product' }).expect(201)
    const uploadId = await seedCompletedUpload(owner)
    const attached = await request(app.getHttpServer()).post(`/api/v1/products/${product.body.id}/files`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', `attach-${randomUUID()}`)
      .send({ uploadId }).expect(201)

    await request(app.getHttpServer()).delete(`/api/v1/products/${product.body.id}/files/${attached.body.id}`)
      .set('Cookie', owner.cookie).expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' }))
    const removed = await request(app.getHttpServer()).delete(`/api/v1/products/${product.body.id}/files/${attached.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'remove-product-file').expect(200)
    expect(removed.body).toMatchObject({ id: attached.body.id, productId: product.body.id, status: 'DELETED' })
    await request(app.getHttpServer()).delete(`/api/v1/products/${product.body.id}/files/${attached.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'remove-product-file')
      .expect('Idempotency-Replayed', 'true').expect(200).expect(removed.body)
    await request(app.getHttpServer()).delete(`/api/v1/products/${product.body.id}/files/${attached.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'remove-product-file-new-key')
      .expect(200).expect(removed.body)
    await request(app.getHttpServer()).get(`/api/v1/products/${product.body.id}/files`)
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body.items).toEqual([]))
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: attached.body.id } }))
      .resolves.toMatchObject({ status: 'DELETED', deletedAt: expect.any(Date) })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: uploadId } }))
      .resolves.toMatchObject({ status: 'COMPLETED', consumedAt: expect.any(Date) })
    const audit = await admin.auditEvent.findMany({ where: {
      tenantId: owner.tenantId, action: 'PRODUCT_FILE_REMOVED', resourceId: attached.body.id,
    } })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      resourceType: 'product_file',
      before: expect.objectContaining({ productId: product.body.id, originalName: 'manual.pdf' }),
      after: { productId: product.body.id, status: 'DELETED', bytesDeleted: false },
    })

    const mismatchProduct = await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `product-${randomUUID()}`)
      .send({ name: 'Different product' }).expect(201)
    await request(app.getHttpServer()).delete(`/api/v1/products/${mismatchProduct.body.id}/files/${attached.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'remove-product-file-mismatch').expect(404)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'PRODUCT_FILE_NOT_FOUND' }))
    await request(app.getHttpServer()).delete(`/api/v1/products/${product.body.id}/files/${attached.body.id}`)
      .set('Cookie', other.cookie).set('Idempotency-Key', 'remove-product-file-cross-tenant').expect(404)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'PRODUCT_FILE_NOT_FOUND' }))

    const archivedProduct = await request(app.getHttpServer()).post('/api/v1/products')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `product-${randomUUID()}`)
      .send({ name: 'Archived product' }).expect(201)
    const archivedUploadId = await seedCompletedUpload(owner)
    const archivedFile = await request(app.getHttpServer()).post(`/api/v1/products/${archivedProduct.body.id}/files`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', `attach-${randomUUID()}`)
      .send({ uploadId: archivedUploadId }).expect(201)
    await request(app.getHttpServer()).delete(`/api/v1/products/${archivedProduct.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', `archive-${randomUUID()}`).expect(200)
    await request(app.getHttpServer()).delete(`/api/v1/products/${archivedProduct.body.id}/files/${archivedFile.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'remove-product-file-archived').expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'PRODUCT_ARCHIVED' }))
  })

  async function seedIdentity(permissions: Array<'product.read' | 'product.manage'>) {
    const suffix = randomUUID()
    const user = await admin.user.create({ data: { emailNormalized: `product-${suffix}@aivoya.local`, displayName: 'Product User' } })
    const tenant = await admin.tenant.create({ data: { slug: `product-${suffix}`, name: 'Product Tenant', createdById: user.id } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
    const role = await admin.role.create({ data: { tenantId: tenant.id, key: `product-${suffix}`, name: 'Product Role' } })
    for (const key of ['product.read', 'product.manage'] as const) await admin.permission.upsert({
      where: { key }, update: {}, create: { key, description: key },
    })
    await admin.rolePermission.createMany({ data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })) })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })
    const issued = await app.get(SessionService).issue({ userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false })
    return { tenantId: tenant.id, actorId: user.id, cookie: `aivoya_session=${issued.token}` }
  }

  async function seedCompletedUpload(owner: { tenantId: string; actorId: string }) {
    return (await admin.fileUpload.create({ data: {
      tenantId: owner.tenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${owner.tenantId}/uploads/${randomUUID()}/manual.pdf`, originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf',
      verifiedSize: 10n, sha256: 'b'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: owner.actorId,
    } })).id
  }
})

function config() {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344', LOG_LEVEL: 'error',
    PHASE_ONE_ENABLED: 'true', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'test-secret', S3_BUCKET: 'aivoya-test',
  }, 'api')
}
