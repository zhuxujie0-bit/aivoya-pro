import { randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  createDatabaseClient,
  PRODUCT_PARSE_ENTITLEMENT_KEY,
  productParsePeriodKey,
  type DatabaseClient,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'
import { PRODUCT_PARSE_COMMAND_HOOK, type ProductParseCommandHook } from '../products/products.service.js'

describe('shared jobs and product parse acceptance', () => {
  let admin: DatabaseClient
  let app: INestApplication
  let faultApp: INestApplication

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    app = await createApi(config())
    faultApp = await createApi(config(), { afterQuotaReserve: async () => { throw new Error('FAULT_AFTER_QUOTA_RESERVE') } })
  })

  afterAll(async () => {
    await Promise.all([app?.close(), faultApp?.close()])
    await admin?.$disconnect()
  })

  it('accepts, replays, and reads a durable parse job with one quota effect', async () => {
    const fixture = await seedFixture(app, ['product.read', 'product.manage', 'job.read'], 10n)
    const first = await request(app.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie)
      .set('Idempotency-Key', 'parse-source')
      .expect(202)
    expect(first.body).toMatchObject({ jobId: expect.any(String), status: 'ACCEPTED' })
    expect(first.headers.location).toBe(`/api/v1/jobs/${first.body.jobId}`)

    await admin.productFile.update({ where: { id: fixture.productFileId }, data: { status: 'PROCESSING' } })
    await request(app.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie)
      .set('Idempotency-Key', 'parse-source-equivalent')
      .expect(202)
      .expect(first.body)

    await request(app.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie)
      .set('Idempotency-Key', 'parse-source')
      .expect('Idempotency-Replayed', 'true')
      .expect(202)
      .expect(first.body)

    await request(app.getHttpServer())
      .get(`/api/v1/jobs/${first.body.jobId}`)
      .set('Cookie', fixture.cookie)
      .expect('Cache-Control', 'no-store')
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        id: first.body.jobId,
        type: 'product.parse.v1',
        status: 'ACCEPTED',
      }))
    await request(app.getHttpServer())
      .get(`/api/v1/products/${fixture.productId}/parse-jobs?limit=10`)
      .set('Cookie', fixture.cookie)
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({
        items: [expect.objectContaining({ id: first.body.jobId, type: 'product.parse.v1' })],
        nextCursor: null,
      }))

    const [bucket, ledger, parseJobs, jobs, outbox, events, audit] = await Promise.all([
      admin.quotaBucket.findFirstOrThrow({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.findMany({ where: { tenantId: fixture.tenantId } }),
      admin.parseJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.outboxEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.systemEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.auditEvent.count({ where: { tenantId: fixture.tenantId, action: 'PRODUCT_PARSE_ACCEPTED' } }),
    ])
    expect(bucket.reservedValue).toBe(1n)
    expect(ledger).toEqual([expect.objectContaining({ action: 'RESERVE', amount: 1n })])
    expect({ parseJobs, jobs, outbox, events, audit }).toEqual({ parseJobs: 1, jobs: 1, outbox: 1, events: 1, audit: 1 })
  })

  it('deduplicates twenty concurrent business-equivalent commands', async () => {
    const fixture = await seedFixture(app, ['product.manage', 'job.read'], 30n)
    const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => request(app.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie)
      .set('Idempotency-Key', `parse-race-${index}`)
      .expect(202)))
    expect(new Set(responses.map(({ body }) => body.jobId)).size).toBe(1)
    await expect(Promise.all([
      admin.parseJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.count({ where: { tenantId: fixture.tenantId } }),
      admin.auditEvent.count({ where: { tenantId: fixture.tenantId, action: 'PRODUCT_PARSE_ACCEPTED' } }),
    ])).resolves.toEqual([1, 1, 1, 1])
  })

  it('rolls back quota and all durable side effects after a post-reserve fault', async () => {
    const fixture = await seedFixture(faultApp, ['product.manage', 'job.read'], 10n)
    await request(faultApp.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie)
      .set('Idempotency-Key', 'parse-fault')
      .expect(500)
    const [bucket, ledger, parseJobs, jobs, outbox, events, audit, idempotency] = await Promise.all([
      admin.quotaBucket.findFirstOrThrow({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.count({ where: { tenantId: fixture.tenantId } }),
      admin.parseJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.outboxEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.systemEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.auditEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.idempotencyRequest.count({ where: { tenantId: fixture.tenantId } }),
    ])
    expect({ reserved: bucket.reservedValue, ledger, parseJobs, jobs, outbox, events, audit, idempotency })
      .toEqual({ reserved: 0n, ledger: 0, parseJobs: 0, jobs: 0, outbox: 0, events: 0, audit: 0, idempotency: 0 })
  })

  it('enforces job-read permission and tenant isolation', async () => {
    const owner = await seedFixture(app, ['product.manage', 'job.read'], 10n)
    const outsider = await seedFixture(app, ['job.read'], 10n)
    const denied = await seedFixture(app, ['product.manage'], 10n)
    const created = await request(app.getHttpServer())
      .post(`/api/v1/products/${owner.productId}/files/${owner.productFileId}/parse`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'isolated-parse').expect(202)
    await request(app.getHttpServer()).get(`/api/v1/jobs/${created.body.jobId}`)
      .set('Cookie', outsider.cookie).expect(404)
    await request(app.getHttpServer()).get(`/api/v1/jobs/${created.body.jobId}`)
      .set('Cookie', denied.cookie).expect(403).expect({ code: 'PERMISSION_DENIED' })
    await request(app.getHttpServer()).get('/api/v1/jobs?limit=51')
      .set('Cookie', owner.cookie).expect(400)
    await request(app.getHttpServer()).get('/api/v1/jobs?limit=50')
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body.items).toEqual([expect.objectContaining({
        id: created.body.jobId,
        type: 'product.parse.v1',
        productId: owner.productId,
        productFileId: owner.productFileId,
        assetId: null,
      })]))
    await request(app.getHttpServer()).get('/api/v1/jobs?limit=50')
      .set('Cookie', outsider.cookie).expect(200)
      .expect({ items: [] })
    await request(app.getHttpServer()).get('/api/v1/jobs?limit=50')
      .set('Cookie', denied.cookie).expect(403).expect({ code: 'PERMISSION_DENIED' })
  })

  it('returns the stable parse-input error for a busy file without an existing job', async () => {
    const fixture = await seedFixture(app, ['product.manage'], 10n)
    await admin.productFile.update({ where: { id: fixture.productFileId }, data: { status: 'PROCESSING' } })
    await request(app.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'busy-file')
      .expect(409).expect({ code: 'PARSE_INPUT_INVALID' })
    await expect(admin.usageLedger.count({ where: { tenantId: fixture.tenantId } })).resolves.toBe(0)
  })

  it('reuses the original product-parse quota when manually recovering', async () => {
    const fixture = await seedFixture(app, ['product.manage', 'job.read', 'job.recover'], 10n)
    const created = await request(app.getHttpServer())
      .post(`/api/v1/products/${fixture.productId}/files/${fixture.productFileId}/parse`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'recoverable-parse').expect(202)
    await admin.backgroundJob.update({ where: { id: created.body.jobId }, data: {
      status: 'DEAD', errorCode: 'LLM_TIMEOUT', finishedAt: new Date(),
    } })
    await request(app.getHttpServer()).post(`/api/v1/system/jobs/${created.body.jobId}/retry`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'retry-parse')
      .send({ reason: 'provider timeout has recovered' }).expect(202)
      .expect({ jobId: created.body.jobId, generation: 1, status: 'ACCEPTED' })
    const ledger = await admin.usageLedger.findMany({
      where: { tenantId: fixture.tenantId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, operationKey: true, bucket: { select: { entitlementKey: true } } },
    })
    expect(ledger).toEqual([
      expect.objectContaining({ action: 'RESERVE', bucket: { entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY } }),
      expect.objectContaining({ action: 'RELEASE', bucket: { entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY } }),
      expect.objectContaining({ action: 'RESERVE', bucket: { entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY } }),
    ])
  })

  async function createApi(nodeConfig: NodeConfig, hook?: ProductParseCommandHook) {
    const builder = Test.createTestingModule({ imports: [AppModule.register(nodeConfig)] })
    if (hook) builder.overrideProvider(PRODUCT_PARSE_COMMAND_HOOK).useValue(hook)
    const module = await builder.compile()
    const nestApp = module.createNestApplication()
    nestApp.use(cookieParser())
    nestApp.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await nestApp.init()
    return nestApp
  }

  async function seedFixture(nestApp: INestApplication, permissions: Array<'product.read' | 'product.manage' | 'job.read' | 'job.recover'>, limit: bigint) {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: { emailNormalized: `parse-${suffix}@aivoya.local`, displayName: 'Parse User' } })
    const tenant = await admin.tenant.create({ data: { slug: `parse-${suffix}`, name: 'Parse Tenant', createdById: actor.id } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: actor.id } })
    const role = await admin.role.create({ data: { tenantId: tenant.id, key: `parse-${suffix}`, name: 'Parse Role' } })
    for (const key of ['product.read', 'product.manage', 'job.read', 'job.recover'] as const) await admin.permission.upsert({
      where: { key }, update: {}, create: { key, description: key },
    })
    await admin.rolePermission.createMany({ data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })) })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })
    const product = await admin.product.create({ data: { tenantId: tenant.id, name: 'Parse Product', createdById: actor.id, updatedById: actor.id } })
    const fileId = randomUUID()
    const upload = await admin.fileUpload.create({ data: {
      tenantId: tenant.id, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${tenant.id}/uploads/${randomUUID()}/source.pdf`, originalName: 'source.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf',
      verifiedSize: 10n, sha256: 'c'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), consumedAt: new Date(),
      consumerType: 'PRODUCT_FILE', consumerId: fileId, createdById: actor.id,
    } })
    const file = await admin.productFile.create({ data: {
      id: fileId, tenantId: tenant.id, productId: product.id, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: upload.originalName, mimeType: upload.detectedMimeType!, size: upload.verifiedSize!,
      sha256: upload.sha256!, kind: 'DOCUMENT', createdById: actor.id,
    } })
    await admin.entitlementDefinition.upsert({ where: { key: PRODUCT_PARSE_ENTITLEMENT_KEY }, update: {}, create: {
      key: PRODUCT_PARSE_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Product parsing', unit: 'file',
    } })
    const plan = await admin.plan.create({ data: { key: `parse-${suffix}`, version: 1, name: 'Parse Test Plan' } })
    await admin.planEntitlement.create({ data: {
      planId: plan.id, planVersion: plan.version, entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY, limitValue: limit,
    } })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
    const subscription = await admin.tenantSubscription.create({ data: {
      tenantId: tenant.id, planId: plan.id, planVersion: plan.version, startsAt: new Date(0),
    } })
    await admin.quotaBucket.create({ data: {
      tenantId: tenant.id, subscriptionId: subscription.id, entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
      periodKey: productParsePeriodKey(), limitValue: limit,
    } })
    const session = await nestApp.get(SessionService).issue({ userId: actor.id, tenantId: tenant.id, membershipId: membership.id, remember: false })
    return { tenantId: tenant.id, productId: product.id, productFileId: file.id, cookie: `aivoya_session=${session.token}` }
  }
})

function config(): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344', LOG_LEVEL: 'error',
    PHASE_ONE_ENABLED: 'true', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'test-secret', S3_BUCKET: 'aivoya-test',
  }, 'api')
}
