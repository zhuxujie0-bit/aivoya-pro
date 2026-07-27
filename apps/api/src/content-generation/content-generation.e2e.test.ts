import { createHash, randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  CONTENT_GENERATION_ENTITLEMENT_KEY,
  contentGenerationPeriodKey,
  createDatabaseClient,
  type DatabaseClient,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import type { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { SessionService } from '../auth/session.service.js'
import { RequestContextMiddleware } from '../common/request-context.middleware.js'
import { ContentGenerationModule } from './content-generation.module.js'
import {
  CONTENT_GENERATION_COMMAND_HOOK,
  type ContentGenerationCommandHook,
} from './content-generation.service.js'

describe('content generation API', () => {
  let admin: DatabaseClient
  let app: INestApplication
  let faultApp: INestApplication

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    app = await createApi(config())
    faultApp = await createApi(config(), {
      afterQuotaReserve: async () => { throw new Error('FAULT_AFTER_GENERATION_QUOTA') },
    })
  })

  afterAll(async () => {
    await Promise.all([app?.close(), faultApp?.close()])
    await admin?.$disconnect()
  })

  it('accepts and replays one fully atomic, sanitized durable generation command', async () => {
    const fixture = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    const body = generationRequest(fixture.productId, {
      folderId: fixture.folderId,
      targetAssetId: fixture.copyAssetId,
      targetAssetVersion: 1,
    })
    const first = await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-secret-key')
      .send(body).expect(202)

    expect(first.body).toEqual({ jobId: expect.any(String), status: 'ACCEPTED' })
    expect(first.headers.location).toBe(`/api/v1/jobs/${first.body.jobId}`)
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-secret-key')
      .send(body).expect('Idempotency-Replayed', 'true').expect(202).expect(first.body)

    const [record, job, bucket, ledger, outbox, events, audit, idempotency] = await Promise.all([
      admin.generationRecord.findFirstOrThrow({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.findFirstOrThrow({ where: { tenantId: fixture.tenantId } }),
      admin.quotaBucket.findFirstOrThrow({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.findMany({ where: { tenantId: fixture.tenantId } }),
      admin.outboxEvent.findMany({ where: { tenantId: fixture.tenantId } }),
      admin.systemEvent.findMany({ where: { tenantId: fixture.tenantId } }),
      admin.auditEvent.findMany({ where: { tenantId: fixture.tenantId, action: 'CONTENT_GENERATION_ACCEPTED' } }),
      admin.idempotencyRequest.findMany({ where: { tenantId: fixture.tenantId } }),
    ])
    expect(job).toMatchObject({
      id: first.body.jobId,
      type: 'content.generate-text.v1',
      status: 'ACCEPTED',
      input: { generationRecordId: record.id },
    })
    expect(record).toMatchObject({
      backgroundJobId: job.id,
      purpose: 'EMAIL',
      status: 'PENDING',
      reservedUnits: 1n,
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestSnapshot: body,
    })
    expect(record.requestHash).toMatch(/^[a-f0-9]{64}$/u)
    expect(job.businessKey).toMatch(/^content-generation:[a-f0-9]{64}$/u)
    expect(bucket.reservedValue).toBe(1n)
    expect(ledger).toEqual([expect.objectContaining({ action: 'RESERVE', amount: 1n })])
    expect({ outbox: outbox.length, events: events.length, audit: audit.length, idempotency: idempotency.length })
      .toEqual({ outbox: 1, events: 1, audit: 1, idempotency: 1 })
    const persisted = JSON.stringify({
      snapshot: record.requestSnapshot,
      audit: audit.map(({ before, after, metadata }) => ({ before, after, metadata })),
      events: events.map(({ publicPayload }) => publicPayload),
      outbox: outbox.map(({ publicPayload, internalPayload }) => ({ publicPayload, internalPayload })),
    })
    expect(persisted).not.toMatch(/generation-secret-key|provider|api.?key|model|prompt\s*:/iu)
  })

  it('deduplicates twenty concurrent repeats into one generation, job, quota, event, and audit effect', async () => {
    const fixture = await seedFixture(app, { permissions: ['content.manage'], limit: 30n })
    const body = generationRequest(fixture.productId)
    const responses = await Promise.all(Array.from({ length: 20 }, () => request(app.getHttpServer())
      .post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'same-generation-race')
      .send(body).expect(202)))
    expect(new Set(responses.map(({ body: responseBody }) => responseBody.jobId)).size).toBe(1)
    await expect(Promise.all([
      admin.generationRecord.count({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.count({ where: { tenantId: fixture.tenantId } }),
      admin.outboxEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.systemEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.auditEvent.count({ where: { tenantId: fixture.tenantId, action: 'CONTENT_GENERATION_ACCEPTED' } }),
      admin.idempotencyRequest.count({ where: { tenantId: fixture.tenantId } }),
    ])).resolves.toEqual([1, 1, 1, 1, 1, 1, 1])
  })

  it('creates distinct generations for distinct idempotency keys and rejects mutation under one key', async () => {
    const fixture = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    const body = generationRequest(fixture.productId)
    const first = await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-identity-a')
      .send(body).expect(202)
    const second = await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-identity-b')
      .send(body).expect(202)
    expect(second.body.jobId).not.toBe(first.body.jobId)
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-identity-a')
      .send({ ...body, tone: 'Changed tone' }).expect(409)
      .expect(({ body: responseBody }) => expect(responseBody).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' }))
    await expect(Promise.all([
      admin.generationRecord.count({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.count({ where: { tenantId: fixture.tenantId } }),
    ])).resolves.toEqual([2, 2, 2])
  })

  it('enforces content.manage, required idempotency, and the strict public contract', async () => {
    const denied = await seedFixture(app, { permissions: [], limit: 10n })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', denied.cookie).set('Idempotency-Key', 'denied-generation')
      .send(generationRequest(denied.productId)).expect(403)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'PERMISSION_DENIED' }))

    const fixture = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).send(generationRequest(fixture.productId)).expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' }))
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'client-provider-forbidden')
      .send({ ...generationRequest(fixture.productId), provider: 'client', model: 'client-model' }).expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))
  })

  it('validates tenant-scoped product, folder, COPY target, evidence, and quota before side effects', async () => {
    const fixture = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    const other = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    for (const invalid of [
      generationRequest(other.productId),
      generationRequest(fixture.productId, { folderId: other.folderId }),
      generationRequest(fixture.productId, { targetAssetId: other.copyAssetId, targetAssetVersion: 1 }),
    ]) {
      await request(app.getHttpServer()).post('/api/v1/content/generate-text')
        .set('Cookie', fixture.cookie).set('Idempotency-Key', randomUUID())
        .send(invalid).expect(404)
    }
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'binary-target')
      .send(generationRequest(fixture.productId, {
        targetAssetId: fixture.binaryAssetId,
        targetAssetVersion: 1,
      })).expect(404).expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_NOT_FOUND' }))
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'stale-target')
      .send(generationRequest(fixture.productId, {
        targetAssetId: fixture.copyAssetId,
        targetAssetVersion: 99,
      })).expect(409).expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_VERSION_CONFLICT' }))

    const sameTenantOtherProduct = await admin.product.create({ data: {
      tenantId: fixture.tenantId, name: 'Other same-tenant product',
      createdById: fixture.actorId, updatedById: fixture.actorId,
    } })
    const otherProductTarget = await seedAsset(
      fixture.tenantId, fixture.actorId, sameTenantOtherProduct.id, 'COPY',
    )
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'other-product-target')
      .send(generationRequest(fixture.productId, {
        targetAssetId: otherProductTarget,
        targetAssetVersion: 1,
      })).expect(404).expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_NOT_FOUND' }))

    const archivedProduct = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    await admin.product.update({ where: { id: archivedProduct.productId }, data: { status: 'ARCHIVED' } })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', archivedProduct.cookie).set('Idempotency-Key', 'archived-product')
      .send(generationRequest(archivedProduct.productId)).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'PRODUCT_ARCHIVED' }))

    const archivedFolder = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    await admin.assetFolder.update({ where: { id: archivedFolder.folderId }, data: { status: 'ARCHIVED' } })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', archivedFolder.cookie).set('Idempotency-Key', 'archived-folder')
      .send(generationRequest(archivedFolder.productId, { folderId: archivedFolder.folderId })).expect(404)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'FOLDER_NOT_FOUND' }))

    const archivedAsset = await seedFixture(app, { permissions: ['content.manage'], limit: 10n })
    await admin.contentAsset.update({ where: { id: archivedAsset.copyAssetId }, data: { status: 'ARCHIVED' } })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', archivedAsset.cookie).set('Idempotency-Key', 'archived-asset')
      .send(generationRequest(archivedAsset.productId, {
        targetAssetId: archivedAsset.copyAssetId,
        targetAssetVersion: 1,
      })).expect(404).expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_NOT_FOUND' }))

    const insufficient = await seedFixture(app, {
      permissions: ['content.manage'], limit: 10n, dimensions: ['FACTS'],
    })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', insufficient.cookie).set('Idempotency-Key', 'insufficient-evidence')
      .send(generationRequest(insufficient.productId)).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
    expect(await admin.usageLedger.count({ where: { tenantId: insufficient.tenantId } })).toBe(0)
    expect((await admin.quotaBucket.findFirstOrThrow({ where: { tenantId: insufficient.tenantId } })).reservedValue).toBe(0n)

    const exhausted = await seedFixture(app, { permissions: ['content.manage'], limit: 0n })
    await request(app.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', exhausted.cookie).set('Idempotency-Key', 'quota-exhausted')
      .send(generationRequest(exhausted.productId)).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'QUOTA_EXCEEDED' }))
  })

  it('rolls back idempotency, quota, generation, job, outbox, event, and audit after a post-reserve fault', async () => {
    const fixture = await seedFixture(faultApp, { permissions: ['content.manage'], limit: 10n })
    await request(faultApp.getHttpServer()).post('/api/v1/content/generate-text')
      .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-fault')
      .send(generationRequest(fixture.productId)).expect(500)
    const [bucket, ledger, generations, jobs, outbox, events, audit, idempotency] = await Promise.all([
      admin.quotaBucket.findFirstOrThrow({ where: { tenantId: fixture.tenantId } }),
      admin.usageLedger.count({ where: { tenantId: fixture.tenantId } }),
      admin.generationRecord.count({ where: { tenantId: fixture.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
      admin.outboxEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.systemEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.auditEvent.count({ where: { tenantId: fixture.tenantId } }),
      admin.idempotencyRequest.count({ where: { tenantId: fixture.tenantId } }),
    ])
    expect({ reserved: bucket.reservedValue, ledger, generations, jobs, outbox, events, audit, idempotency })
      .toEqual({ reserved: 0n, ledger: 0, generations: 0, jobs: 0, outbox: 0, events: 0, audit: 0, idempotency: 0 })
  })

  it('locks product, folder, and target in order before reserving quota and holds them through acceptance', async () => {
    let reached!: () => void
    const reachedLocks = new Promise<void>((resolve) => { reached = resolve })
    let release!: () => void
    const releaseAcceptance = new Promise<void>((resolve) => { release = resolve })
    const controlledApp = await createApi(config(), {
      afterQuotaReserve: async () => {
        reached()
        await releaseAcceptance
      },
    })
    try {
      const fixture = await seedFixture(controlledApp, { permissions: ['content.manage'], limit: 10n })
      const acceptance = request(controlledApp.getHttpServer()).post('/api/v1/content/generate-text')
        .set('Cookie', fixture.cookie).set('Idempotency-Key', 'generation-resource-locks')
        .send(generationRequest(fixture.productId, {
          folderId: fixture.folderId,
          targetAssetId: fixture.copyAssetId,
          targetAssetVersion: 1,
        })).expect(202)
      const accepted = acceptance.then((response) => response)
      await reachedLocks

      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM products WHERE id = ${fixture.productId}::uuid FOR UPDATE NOWAIT
      `)).rejects.toBeDefined()
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM asset_folders WHERE id = ${fixture.folderId}::uuid FOR UPDATE NOWAIT
      `)).rejects.toBeDefined()
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM content_assets WHERE id = ${fixture.copyAssetId}::uuid FOR UPDATE NOWAIT
      `)).rejects.toBeDefined()

      release()
      await accepted
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM products WHERE id = ${fixture.productId}::uuid FOR UPDATE NOWAIT
      `)).resolves.toHaveLength(1)
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM asset_folders WHERE id = ${fixture.folderId}::uuid FOR UPDATE NOWAIT
      `)).resolves.toHaveLength(1)
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM content_assets WHERE id = ${fixture.copyAssetId}::uuid FOR UPDATE NOWAIT
      `)).resolves.toHaveLength(1)
    } finally {
      release?.()
      await controlledApp.close()
    }
  })

  async function createApi(nodeConfig: NodeConfig, hook?: ContentGenerationCommandHook) {
    const builder = Test.createTestingModule({ imports: [ContentGenerationModule.register(nodeConfig)] })
    if (hook) builder.overrideProvider(CONTENT_GENERATION_COMMAND_HOOK).useValue(hook)
    const module = await builder.compile()
    const nestApp = module.createNestApplication({ logger: false })
    const contexts = new RequestContextMiddleware()
    nestApp.use((req: Request, res: Response, next: NextFunction) => contexts.use(req, res, next))
    nestApp.use(cookieParser())
    nestApp.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await nestApp.init()
    return nestApp
  }

  async function seedFixture(nestApp: INestApplication, options: {
    permissions: Array<'content.manage'>
    limit: bigint
    dimensions?: Array<'FACTS' | 'ADVANTAGES' | 'BENEFITS'>
  }) {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: {
      emailNormalized: `generation-${suffix}@aivoya.local`, displayName: 'Generation User',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `generation-${suffix}`, name: 'Generation Tenant', createdById: actor.id,
    } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: actor.id } })
    const role = await admin.role.create({ data: {
      tenantId: tenant.id, key: `generation-${suffix}`, name: 'Generation Role',
    } })
    await admin.permission.upsert({ where: { key: 'content.manage' }, update: {}, create: {
      key: 'content.manage', description: 'content.manage',
    } })
    await admin.rolePermission.createMany({ data: options.permissions.map((permissionKey) => ({
      tenantId: tenant.id, roleId: role.id, permissionKey,
    })) })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })
    const product = await admin.product.create({ data: {
      tenantId: tenant.id, name: 'Evidence Product', createdById: actor.id, updatedById: actor.id,
    } })
    const folder = await admin.assetFolder.create({ data: {
      tenantId: tenant.id, name: 'Generated', normalizedName: 'generated',
      createdById: actor.id, updatedById: actor.id,
    } })
    const copyAsset = await seedAsset(tenant.id, actor.id, product.id, 'COPY')
    const binaryAsset = await seedAsset(tenant.id, actor.id, product.id, 'DOCUMENT')
    const productFile = await seedProductFile(tenant.id, actor.id, product.id)
    for (const dimension of options.dimensions ?? ['FACTS', 'BENEFITS']) {
      await seedKnowledge(tenant.id, actor.id, product.id, productFile.id, dimension)
    }
    await seedQuota(tenant.id, suffix, options.limit)
    const session = await nestApp.get(SessionService).issue({
      userId: actor.id, tenantId: tenant.id, membershipId: membership.id, remember: false,
    })
    return {
      tenantId: tenant.id,
      actorId: actor.id,
      productId: product.id,
      folderId: folder.id,
      copyAssetId: copyAsset,
      binaryAssetId: binaryAsset,
      cookie: `aivoya_session=${session.token}`,
    }
  }

  async function seedAsset(tenantId: string, actorId: string, productId: string, kind: 'COPY' | 'DOCUMENT') {
    const asset = await admin.contentAsset.create({ data: {
      tenantId, productId, kind, currentVersionNumber: 1, createdById: actorId, updatedById: actorId,
    } })
    await admin.contentAssetVersion.create({ data: {
      tenantId, assetId: asset.id, versionNumber: 1, title: `${kind} target`,
      body: kind === 'COPY' ? 'Existing draft' : null,
      ...(kind === 'DOCUMENT' ? {
        objectKey: `tenants/${tenantId}/assets/${asset.id}/document.pdf`,
        mimeType: 'application/pdf', size: 10n, sha256: 'd'.repeat(64),
      } : {}),
      createdById: actorId,
    } })
    return asset.id
  }

  async function seedProductFile(tenantId: string, actorId: string, productId: string) {
    const fileId = randomUUID()
    const upload = await admin.fileUpload.create({ data: {
      tenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${tenantId}/uploads/${randomUUID()}/evidence.txt`, originalName: 'evidence.txt',
      declaredMimeType: 'text/plain', declaredSize: 20n, detectedMimeType: 'text/plain',
      verifiedSize: 20n, sha256: 'e'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), consumedAt: new Date(),
      consumerType: 'PRODUCT_FILE', consumerId: fileId, createdById: actorId,
    } })
    return admin.productFile.create({ data: {
      id: fileId, tenantId, productId, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: upload.originalName, mimeType: upload.detectedMimeType!, size: upload.verifiedSize!,
      sha256: upload.sha256!, kind: 'DOCUMENT', status: 'PARSED', createdById: actorId,
    } })
  }

  async function seedKnowledge(
    tenantId: string,
    actorId: string,
    productId: string,
    productFileId: string,
    dimension: 'FACTS' | 'ADVANTAGES' | 'BENEFITS',
  ) {
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId, dimension, currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: `${dimension} title`,
      body: `${dimension} evidence-backed body`, confidence: 90, origin: 'HUMAN_REVISED', createdById: actorId,
    } })
    await admin.knowledgeEvidence.create({ data: {
      tenantId, knowledgeVersionId: version.id, productFileId, locatorType: 'WHOLE_FILE',
      excerpt: `${dimension} source excerpt`, excerptSha256: createHash('sha256').update(dimension).digest('hex'),
      confidence: 90,
    } })
  }

  async function seedQuota(tenantId: string, suffix: string, limit: bigint) {
    await admin.entitlementDefinition.upsert({
      where: { key: CONTENT_GENERATION_ENTITLEMENT_KEY }, update: {}, create: {
        key: CONTENT_GENERATION_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Content generation', unit: 'generation',
      },
    })
    const plan = await admin.plan.create({ data: { key: `generation-${suffix}`, version: 1, name: 'Generation Plan' } })
    await admin.planEntitlement.create({ data: {
      planId: plan.id, planVersion: plan.version,
      entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY, limitValue: limit,
    } })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
    const subscription = await admin.tenantSubscription.create({ data: {
      tenantId, planId: plan.id, planVersion: plan.version, startsAt: new Date(0),
    } })
    await admin.quotaBucket.create({ data: {
      tenantId, subscriptionId: subscription.id, entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
      periodKey: contentGenerationPeriodKey(), limitValue: limit,
    } })
  }
})

function generationRequest(productId: string, overrides: Record<string, unknown> = {}) {
  return {
    productId,
    purpose: 'EMAIL',
    channel: 'EMAIL',
    market: 'Germany',
    language: 'en-US',
    targetRole: 'Engineering Manager',
    tone: 'Professional',
    ...overrides,
  }
}

function config(): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344', LOG_LEVEL: 'error',
    PHASE_ONE_ENABLED: 'true', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'test-secret', S3_BUCKET: 'aivoya-test',
  }, 'api')
}
