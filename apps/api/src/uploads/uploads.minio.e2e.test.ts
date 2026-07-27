import { createHash, randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createDatabaseClient, type DatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { startMinioFixture, type MinioFixture } from '@aivoya/provider-sdk/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'

describe('multipart uploads API with real MinIO', () => {
  let app: INestApplication
  let admin: DatabaseClient
  let minio: MinioFixture

  beforeAll(async () => {
    minio = await startMinioFixture()
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const module = await Test.createTestingModule({ imports: [AppModule.register(config(minio))] }).compile()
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
    await minio?.stop()
  })

  it('uploads two signed parts and verifies the immutable object hash', async () => {
    const identity = await seedIdentity()
    const first = new Uint8Array(5 * 1024 * 1024).fill(0x61)
    first.set(new TextEncoder().encode('%PDF-1.7\n'))
    const second = new TextEncoder().encode('\n%%EOF\n')
    const sha256 = createHash('sha256').update(first).update(second).digest('hex')
    const created = await request(app.getHttpServer())
      .post('/api/v1/uploads')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', `minio-create-${randomUUID()}`)
      .send({
        originalName: 'manual.pdf',
        declaredMimeType: 'application/pdf',
        size: String(first.length + second.length),
        sha256,
      })
      .expect(201)
    expect(created.body).toMatchObject({ partCount: 2, partSize: String(5 * 1024 * 1024) })

    const signed = await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/parts`)
      .set('Cookie', identity.cookie)
      .send({ partNumbers: [1, 2] })
      .expect(200)
    const parts = []
    for (const [index, bytes] of [first, second].entries()) {
      const uploaded = await fetch(signed.body.parts[index].url, {
        method: 'PUT', body: new Blob([bytes]),
      })
      expect(uploaded.ok).toBe(true)
      parts.push({ partNumber: index + 1, etag: uploaded.headers.get('etag')! })
    }

    await request(app.getHttpServer())
      .post(`/api/v1/uploads/${created.body.uploadId}/complete`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', `minio-complete-${randomUUID()}`)
      .send({ parts })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        id: created.body.uploadId,
        status: 'COMPLETED',
        detectedMimeType: 'application/pdf',
        verifiedSize: String(first.length + second.length),
        sha256,
      }))
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: created.body.uploadId } }))
      .resolves.toMatchObject({ tenantId: identity.tenantId, status: 'COMPLETED', sha256 })
  })

  async function seedIdentity() {
    const suffix = randomUUID()
    const user = await admin.user.create({
      data: { emailNormalized: `minio-${suffix}@aivoya.local`, displayName: 'MinIO User' },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `minio-${suffix}`, name: 'MinIO Tenant', createdById: user.id },
    })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
    const role = await admin.role.create({
      data: { tenantId: tenant.id, key: `minio-${suffix}`, name: 'MinIO Role' },
    })
    await admin.permission.upsert({
      where: { key: 'product.manage' }, update: {},
      create: { key: 'product.manage', description: 'Manage products' },
    })
    await admin.rolePermission.create({
      data: { tenantId: tenant.id, roleId: role.id, permissionKey: 'product.manage' },
    })
    await admin.membershipRole.create({
      data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id },
    })
    const issued = await app.get(SessionService).issue({
      userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false,
    })
    return { tenantId: tenant.id, cookie: `aivoya_session=${issued.token}` }
  }
})

function config(minio: MinioFixture): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    LOG_LEVEL: 'error', PHASE_ONE_ENABLED: 'true',
    S3_ENDPOINT: minio.endpoint, S3_REGION: minio.region,
    S3_ACCESS_KEY_ID: minio.accessKeyId, S3_SECRET_ACCESS_KEY: minio.secretAccessKey,
    S3_BUCKET: minio.bucket, S3_FORCE_PATH_STYLE: 'true',
    UPLOAD_PART_SIZE_BYTES: String(5 * 1024 * 1024),
  }, 'api')
}
