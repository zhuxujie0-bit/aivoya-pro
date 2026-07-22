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

describe('knowledge review API', () => {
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

  afterAll(async () => {
    await app?.close()
    await admin?.$disconnect()
  })

  it('reads, revises, doubts, deletes, restores, lists history, and rolls back immutably', async () => {
    const fixture = await seedFixture(['product.read', 'product.manage'])
    const listed = await request(app.getHttpServer())
      .get(`/api/v1/products/${fixture.productId}/knowledge?limit=10`)
      .set('Cookie', fixture.cookie).expect(200)
    expect(listed.body).toEqual({
      items: [expect.objectContaining({
        id: fixture.entryId,
        dimension: 'FACTS',
        status: 'ACTIVE',
        version: 1,
        currentVersion: expect.objectContaining({ versionNumber: 1, origin: 'AI_EXTRACTED' }),
      })],
      nextCursor: null,
    })
    expect(JSON.stringify(listed.body)).not.toContain(fixture.tenantId)

    const revised = await request(app.getHttpServer()).patch(`/api/v1/knowledge/${fixture.entryId}`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'revise-knowledge')
      .send({ version: 1, title: 'Reviewed fact', body: 'Reviewed body', evidenceIds: [fixture.evidenceId] })
      .expect(200)
    expect(revised.body).toMatchObject({
      version: 2,
      currentVersionNumber: 2,
    })
    expect(JSON.stringify(revised.body)).not.toContain('Original evidence')
    await request(app.getHttpServer()).get(`/api/v1/knowledge/${fixture.entryId}`)
      .set('Cookie', fixture.cookie).expect(({ body }) => expect(body.currentVersion).toMatchObject({
        versionNumber: 2,
        title: 'Reviewed fact',
        origin: 'HUMAN_REVISED',
        actorId: fixture.actorId,
        evidenceCount: 1,
      }))
    const replay = await request(app.getHttpServer()).patch(`/api/v1/knowledge/${fixture.entryId}`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'revise-knowledge')
      .send({ version: 1, title: 'Reviewed fact', body: 'Reviewed body', evidenceIds: [fixture.evidenceId] })
      .expect('Idempotency-Replayed', 'true').expect(200)
    expect(replay.body).toEqual(revised.body)
    await request(app.getHttpServer()).patch(`/api/v1/knowledge/${fixture.entryId}`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'stale-revision')
      .send({ version: 1, title: 'Stale', body: 'Stale', evidenceIds: [] })
      .expect(409).expect(({ body }) => expect(body).toMatchObject({ code: 'KNOWLEDGE_VERSION_CONFLICT' }))

    const doubted = await command('post', `/api/v1/knowledge/${fixture.entryId}/doubt`, fixture.cookie, 'doubt-knowledge', { version: 2 })
    expect(doubted.body).toMatchObject({ status: 'DOUBTED', version: 3 })
    await request(app.getHttpServer()).get(`/api/v1/products/${fixture.productId}/knowledge?limit=10`)
      .set('Cookie', fixture.cookie).expect(({ body }) => expect(body.items).toHaveLength(0))
    await request(app.getHttpServer()).get(`/api/v1/products/${fixture.productId}/knowledge?limit=10&includeDoubted=true`)
      .set('Cookie', fixture.cookie).expect(({ body }) => expect(body.items).toHaveLength(1))

    const deleted = await command('delete', `/api/v1/knowledge/${fixture.entryId}`, fixture.cookie, 'delete-knowledge', { version: 3 })
    expect(deleted.body).toMatchObject({ status: 'DELETED', version: 4 })
    const deleteNoop = await command('delete', `/api/v1/knowledge/${fixture.entryId}`, fixture.cookie, 'delete-knowledge-noop', { version: 4 })
    expect(deleteNoop.body).toMatchObject({ status: 'DELETED', version: 4 })
    const restored = await command('post', `/api/v1/knowledge/${fixture.entryId}/restore`, fixture.cookie, 'restore-knowledge', { version: 4 })
    expect(restored.body).toMatchObject({ status: 'DOUBTED', version: 5 })

    const history = await request(app.getHttpServer()).get(`/api/v1/knowledge/${fixture.entryId}/versions?limit=10`)
      .set('Cookie', fixture.cookie).expect(200)
    expect(history.body.items.map((version: { versionNumber: number }) => version.versionNumber)).toEqual([2, 1])
    const rolledBack = await command('post', `/api/v1/knowledge/${fixture.entryId}/rollback`, fixture.cookie, 'rollback-knowledge', {
      version: 5, targetVersionId: fixture.versionId,
    })
    expect(rolledBack.body).toMatchObject({
      version: 6,
      currentVersionNumber: 3,
    })
    await request(app.getHttpServer()).get(`/api/v1/knowledge/${fixture.entryId}`)
      .set('Cookie', fixture.cookie).expect(({ body }) => expect(body.currentVersion).toMatchObject({
        versionNumber: 3,
        origin: 'ROLLBACK',
        restoredFromVersionId: fixture.versionId,
      }))
    await command('post', `/api/v1/knowledge/${fixture.entryId}/restore`, fixture.cookie, 'restore-noop-new-key', { version: 6 })
    await expect(admin.auditEvent.count({
      where: { tenantId: fixture.tenantId, resourceId: fixture.entryId, action: 'KNOWLEDGE_RESTORED' },
    })).resolves.toBe(2)
    await expect(admin.knowledgeVersion.count({ where: { entryId: fixture.entryId } })).resolves.toBe(3)
  })

  it('enforces permissions, validates UUIDs, and hides cross-tenant entries', async () => {
    const owner = await seedFixture(['product.read', 'product.manage'])
    const outsider = await seedFixture(['product.read', 'product.manage'])
    const reader = await seedFixture(['product.read'])
    await request(app.getHttpServer()).get(`/api/v1/knowledge/${owner.entryId}`)
      .set('Cookie', outsider.cookie).expect(404)
    await request(app.getHttpServer()).get('/api/v1/knowledge/not-a-uuid')
      .set('Cookie', owner.cookie).expect(400).expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))
    await request(app.getHttpServer()).patch(`/api/v1/knowledge/${reader.entryId}`)
      .set('Cookie', reader.cookie).set('Idempotency-Key', 'reader-cannot-edit')
      .send({ version: 1, title: 'Denied', body: 'Denied', evidenceIds: [] })
      .expect(403).expect({ code: 'PERMISSION_DENIED' })
  })

  function command(method: 'post' | 'delete', path: string, cookie: string, key: string, body: unknown) {
    return request(app.getHttpServer())[method](path)
      .set('Cookie', cookie).set('Idempotency-Key', key).send(body).expect(200)
  }

  async function seedFixture(permissions: Array<'product.read' | 'product.manage'>) {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: { emailNormalized: `knowledge-api-${suffix}@aivoya.local`, displayName: 'Reviewer' } })
    const tenant = await admin.tenant.create({ data: { slug: `knowledge-api-${suffix}`, name: 'Knowledge API', createdById: actor.id } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: actor.id } })
    const role = await admin.role.create({ data: { tenantId: tenant.id, key: `knowledge-api-${suffix}`, name: 'Reviewer' } })
    for (const key of ['product.read', 'product.manage'] as const) await admin.permission.upsert({ where: { key }, update: {}, create: { key, description: key } })
    await admin.rolePermission.createMany({ data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })) })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })
    const product = await admin.product.create({ data: { tenantId: tenant.id, name: 'Knowledge Product', createdById: actor.id, updatedById: actor.id } })
    const fileId = randomUUID()
    const upload = await admin.fileUpload.create({ data: {
      tenantId: tenant.id, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${tenant.id}/uploads/${randomUUID()}/knowledge.pdf`, originalName: 'knowledge.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf', verifiedSize: 10n,
      sha256: 'd'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n, partCount: 1,
      expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), consumedAt: new Date(),
      consumerType: 'PRODUCT_FILE', consumerId: fileId, createdById: actor.id,
    } })
    const file = await admin.productFile.create({ data: {
      id: fileId, tenantId: tenant.id, productId: product.id, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: upload.originalName, mimeType: upload.detectedMimeType!, size: upload.verifiedSize!, sha256: upload.sha256!,
      kind: 'DOCUMENT', status: 'PARSED', createdById: actor.id,
    } })
    const job = await admin.backgroundJob.create({ data: {
      tenantId: tenant.id, type: 'product.parse.v1', businessKey: `knowledge-api:${file.id}`,
      status: 'SUCCEEDED', requestedById: actor.id, requestId: randomUUID(), input: { parseJobId: randomUUID() }, result: {
        productId: product.id, productFileId: file.id, knowledgeVersionCount: 1,
      },
    } })
    const parseJob = await admin.parseJob.create({ data: {
      tenantId: tenant.id, productId: product.id, productFileId: file.id, backgroundJobId: job.id,
      pipelineVersion: 'v1', requestedById: actor.id,
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId: tenant.id, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actor.id, updatedById: actor.id,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId: tenant.id, entryId: entry.id, versionNumber: 1, title: 'Original fact', body: 'Original body',
      confidence: 90, origin: 'AI_EXTRACTED', sourceParseJobId: parseJob.id, createdById: actor.id,
    } })
    const evidence = await admin.knowledgeEvidence.create({ data: {
      tenantId: tenant.id, knowledgeVersionId: version.id, productFileId: file.id, locatorType: 'PAGE', pageNumber: 1,
      excerpt: 'Original evidence', excerptSha256: 'e'.repeat(64), confidence: 92,
    } })
    const session = await app.get(SessionService).issue({ userId: actor.id, tenantId: tenant.id, membershipId: membership.id, remember: false })
    return {
      tenantId: tenant.id,
      actorId: actor.id,
      productId: product.id,
      entryId: entry.id,
      versionId: version.id,
      evidenceId: evidence.id,
      cookie: `aivoya_session=${session.token}`,
    }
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
