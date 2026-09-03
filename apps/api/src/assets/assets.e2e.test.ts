import { randomUUID } from 'node:crypto'

import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import { createDatabaseClient, type DatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { ObjectStorageProvider, StoredObject } from '@aivoya/provider-sdk'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AuthLoginAbuseModule } from '../auth/auth-login-abuse.module.js'
import { SessionService } from '../auth/session.service.js'
import { RequestContextMiddleware } from '../common/request-context.middleware.js'
import { AssetsModule } from './assets.module.js'

const OBJECT_STORAGE_PROVIDER = Symbol.for('aivoya.object-storage-provider')

type Permission = 'content.read' | 'content.manage'
type Identity = Readonly<{ tenantId: string; actorId: string; cookie: string }>

class StorageFake implements ObjectStorageProvider {
  readonly downloadCalls: Array<{ key: string; expiresInSeconds: number; tenantId: string }> = []
  /** disposition 单独记一份，不混进 downloadCalls——避免动到既有的严格 toEqual 断言。 */
  readonly downloadDispositions: Array<'inline' | 'attachment' | undefined> = []

  async createMultipart(input: { key: string }) { return { key: input.key, uploadId: randomUUID() } }
  async signPart(input: { key: string; partNumber: number; expiresInSeconds: number }) {
    return { url: `https://signed.invalid/part/${input.partNumber}`, expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000) }
  }
  async completeMultipart(input: { key: string }) { return this.object(input.key) }
  async abortMultipart() {}
  async headObject(input: { key: string }) { return this.object(input.key) }
  async getObject() { return new ReadableStream<Uint8Array>({ start: (controller) => controller.close() }) }
  async signDownload(
    input: { key: string; expiresInSeconds: number; disposition?: 'inline' | 'attachment' },
    context: { tenantId: string },
  ) {
    this.downloadCalls.push({ key: input.key, expiresInSeconds: input.expiresInSeconds, tenantId: context.tenantId })
    this.downloadDispositions.push(input.disposition)
    return {
      url: `https://signed.invalid/download?signature=asset-download-secret&key=${encodeURIComponent(input.key)}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1_000),
    }
  }
  async deleteObject() {}

  private object(key: string): StoredObject {
    return { key, size: 10n, etag: 'etag', contentType: 'application/pdf', lastModified: new Date(), metadata: {} }
  }
}

describe('asset folders and assets API', () => {
  let app: INestApplication
  let admin: DatabaseClient
  const storage = new StorageFake()

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const module = await Test.createTestingModule({
      imports: [AuthLoginAbuseModule.register(config()), AssetsModule.register(config())],
    })
      .overrideProvider(OBJECT_STORAGE_PROVIDER)
      .useValue(storage)
      .compile()
    app = module.createNestApplication()
    app.use(cookieParser())
    const requestContext = new RequestContextMiddleware()
    app.use(requestContext.use.bind(requestContext))
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
  })

  afterAll(async () => { await app?.close(); await admin?.$disconnect() })

  it('guards and idempotently manages a paginated folder lifecycle', async () => {
    const owner = await seedIdentity(['content.read', 'content.manage'])
    const reader = await seedIdentity(['content.read'])
    const denied = await seedIdentity([])

    const root = await request(app.getHttpServer()).post('/api/v1/asset-folders')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'folder-root')
      .send({ name: 'Campaigns', parentId: null }).expect(201)
    expect(root.body).toMatchObject({ name: 'Campaigns', parentId: null, status: 'ACTIVE', version: 1 })
    await request(app.getHttpServer()).post('/api/v1/asset-folders')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'folder-root')
      .send({ name: 'Campaigns', parentId: null })
      .expect('Idempotency-Replayed', 'true').expect(201).expect(root.body)
    await request(app.getHttpServer()).post('/api/v1/asset-folders')
      .set('Cookie', owner.cookie).send({ name: 'Missing key', parentId: null })
      .expect(400).expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' }))
    await request(app.getHttpServer()).post('/api/v1/asset-folders')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'folder-root')
      .send({ name: 'Reused key', parentId: null })
      .expect(409).expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' }))

    const first = await createFolder(owner, 'First child', root.body.id, 'folder-first')
    const second = await createFolder(owner, 'Second child', root.body.id, 'folder-second')
    const page = await request(app.getHttpServer())
      .get(`/api/v1/asset-folders?parentId=${root.body.id}&limit=1`)
      .set('Cookie', owner.cookie).expect(200)
    expect(page.body).toMatchObject({ items: [expect.any(Object)], nextCursor: expect.any(String) })
    const next = await request(app.getHttpServer())
      .get(`/api/v1/asset-folders?parentId=${root.body.id}&limit=1&cursor=${encodeURIComponent(page.body.nextCursor)}`)
      .set('Cookie', owner.cookie).expect(200)
    expect(new Set([...page.body.items, ...next.body.items].map(({ id }: { id: string }) => id)))
      .toEqual(new Set([first.id, second.id]))

    await request(app.getHttpServer()).delete(`/api/v1/asset-folders/${root.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'folder-nonempty')
      .send({ version: root.body.version }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'FOLDER_NOT_EMPTY' }))
    const updated = await request(app.getHttpServer()).patch(`/api/v1/asset-folders/${first.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'folder-update')
      .send({ version: first.version, name: 'First child revised' }).expect(200)
    expect(updated.body).toMatchObject({ name: 'First child revised', version: 2 })
    await request(app.getHttpServer()).patch(`/api/v1/asset-folders/${first.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'folder-stale')
      .send({ version: first.version, name: 'Stale' }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'FOLDER_VERSION_CONFLICT' }))

    await archiveFolder(owner, first.id, updated.body.version, 'archive-first')
    await archiveFolder(owner, second.id, second.version, 'archive-second')
    await archiveFolder(owner, root.body.id, root.body.version, 'archive-root')
    const archivedPage = await request(app.getHttpServer())
      .get('/api/v1/asset-folders?includeArchived=true&limit=20')
      .set('Cookie', owner.cookie).expect(200)
    expect(archivedPage.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: root.body.id, status: 'ARCHIVED' }),
    ]))

    await request(app.getHttpServer()).get('/api/v1/asset-folders?limit=20')
      .set('Cookie', reader.cookie).expect(200)
    await request(app.getHttpServer()).post('/api/v1/asset-folders')
      .set('Cookie', reader.cookie).set('Idempotency-Key', 'reader-folder')
      .send({ name: 'Denied', parentId: null }).expect(403)
    await request(app.getHttpServer()).get('/api/v1/asset-folders?limit=20')
      .set('Cookie', denied.cookie).expect(403)
  })

  it('creates text and binary assets, replays, revises, filters, approves, archives, and isolates tenants', async () => {
    const owner = await seedIdentity(['content.read', 'content.manage'])
    const outsider = await seedIdentity(['content.read', 'content.manage'])
    const folder = await createFolder(owner, 'Assets', null, 'asset-folder')
    const product = await seedProduct(owner)

    const text = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'text-asset')
      .send({
        kind: 'COPY', folderId: folder.id, productId: product.id, title: 'Launch email',
        body: 'Sensitive launch body', language: 'en', channel: 'EMAIL', market: 'US', targetRole: 'Buyer',
      }).expect(201)
    expect(text.body).toMatchObject({
      folderId: folder.id, productId: product.id, kind: 'COPY', status: 'DRAFT', version: 1,
      currentVersion: { versionNumber: 1, title: 'Launch email', body: 'Sensitive launch body' },
    })
    expect(JSON.stringify(text.body)).not.toMatch(/objectKey|uploadId|createdById/)
    await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'text-asset')
      .send({
        kind: 'COPY', folderId: folder.id, productId: product.id, title: 'Launch email',
        body: 'Sensitive launch body', language: 'en', channel: 'EMAIL', market: 'US', targetRole: 'Buyer',
      }).expect('Idempotency-Replayed', 'true').expect(201).expect(text.body)

    const uploadId = await seedCompletedUpload(owner, 'manual.pdf')
    const binary = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'binary-asset')
      .send({ kind: 'DOCUMENT', folderId: folder.id, uploadId, title: 'Technical drawing', language: 'en' })
      .expect(201)
    expect(binary.body.currentVersion).toMatchObject({ body: null, mimeType: 'application/pdf', size: '10' })
    expect(JSON.stringify(binary.body)).not.toContain(uploadId)

    const secondText = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'text-asset-second')
      .send({
        kind: 'COPY', folderId: folder.id, productId: product.id, title: 'Second launch email',
        body: 'Second body', language: 'en', channel: 'EMAIL', market: 'US', targetRole: 'Buyer',
      }).expect(201)

    const filtered = await request(app.getHttpServer())
      .get(`/api/v1/assets?folderId=${folder.id}&productId=${product.id}&kind=COPY&status=DRAFT&channel=EMAIL&market=US&limit=1`)
      .set('Cookie', owner.cookie).expect(200)
    expect(filtered.body).toMatchObject({ items: [expect.any(Object)], nextCursor: expect.any(String) })
    const filteredNext = await request(app.getHttpServer())
      .get(`/api/v1/assets?folderId=${folder.id}&productId=${product.id}&kind=COPY&status=DRAFT&channel=EMAIL&market=US&limit=1&cursor=${encodeURIComponent(filtered.body.nextCursor)}`)
      .set('Cookie', owner.cookie).expect(200)
    expect(new Set([...filtered.body.items, ...filteredNext.body.items].map(({ id }: { id: string }) => id)))
      .toEqual(new Set([text.body.id, secondText.body.id]))
    await request(app.getHttpServer()).get('/api/v1/assets?limit=1&cursor=not-a-cursor')
      .set('Cookie', owner.cookie).expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'INVALID_CURSOR' }))
    await request(app.getHttpServer()).get(`/api/v1/assets/${text.body.id}`)
      .set('Cookie', outsider.cookie).expect(404)

    const revised = await request(app.getHttpServer()).patch(`/api/v1/assets/${text.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'revise-asset')
      .send({ version: 1, title: 'Launch email v2', body: 'Sensitive revised body', changeNote: 'Review' })
      .expect(200)
    expect(revised.body).toMatchObject({ version: 2, currentVersion: { versionNumber: 2, title: 'Launch email v2' } })
    await request(app.getHttpServer()).patch(`/api/v1/assets/${text.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'stale-asset')
      .send({ version: 1, title: 'Stale' }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_VERSION_CONFLICT' }))
    const history = await request(app.getHttpServer()).get(`/api/v1/assets/${text.body.id}/versions?limit=10`)
      .set('Cookie', owner.cookie).expect(200)
    expect(history.body.items.map(({ versionNumber }: { versionNumber: number }) => versionNumber)).toEqual([2, 1])

    const approved = await request(app.getHttpServer()).post(`/api/v1/assets/${text.body.id}/approve`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'approve-asset')
      .send({ version: 2 }).expect(200)
    expect(approved.body).toMatchObject({ status: 'APPROVED', version: 3 })
    const archived = await request(app.getHttpServer()).delete(`/api/v1/assets/${text.body.id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'archive-asset')
      .send({ version: 3 }).expect(200)
    expect(archived.body).toMatchObject({
      status: 'ARCHIVED', version: 4, archivedFromStatus: 'APPROVED',
      archivedAt: expect.any(String), archivedById: owner.actorId,
    })
    await request(app.getHttpServer()).get('/api/v1/assets?limit=100')
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body.items.map((item: { id: string }) => item.id)).not.toContain(text.body.id))
    await request(app.getHttpServer()).get('/api/v1/assets?status=ARCHIVED&limit=100')
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body.items.map((item: { id: string }) => item.id)).toContain(text.body.id))
    await request(app.getHttpServer()).post(`/api/v1/assets/${text.body.id}/approve`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'approve-archived')
      .send({ version: 4 }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_NOT_APPROVABLE' }))

    const restored = await request(app.getHttpServer()).post(`/api/v1/assets/${text.body.id}/restore`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'restore-asset')
      .send({ version: 4 }).expect(200)
    expect(restored.body).toMatchObject({
      status: 'APPROVED', version: 5, archivedAt: null, archivedById: null, archivedFromStatus: null,
    })
    await request(app.getHttpServer()).post(`/api/v1/assets/${text.body.id}/restore`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'restore-not-archived')
      .send({ version: 5 }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_NOT_ARCHIVED' }))

    const legacy = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'legacy-unknown-asset')
      .send({ kind: 'COPY', title: 'Legacy unknown archive', body: 'Body' }).expect(201)
    await admin.contentAsset.update({ where: { id: legacy.body.id }, data: {
      status: 'ARCHIVED', archivedAt: new Date(), archivedById: owner.actorId, archivedFromStatus: null,
    } })
    await request(app.getHttpServer()).post(`/api/v1/assets/${legacy.body.id}/restore`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'legacy-unknown-restore')
      .send({ version: legacy.body.version }).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_RESTORE_STATUS_UNKNOWN' }))

    await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', outsider.cookie).set('Idempotency-Key', 'wrong-folder')
      .send({ kind: 'COPY', folderId: folder.id, title: 'Hidden link', body: 'No' }).expect(404)
    const otherUpload = await seedCompletedUpload(owner, 'other.pdf')
    await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', outsider.cookie).set('Idempotency-Key', 'wrong-upload')
      .send({ kind: 'DOCUMENT', uploadId: otherUpload, title: 'Hidden upload' }).expect(404)

    const audits = await admin.auditEvent.findMany({ where: { tenantId: owner.tenantId } })
    expect(audits.length).toBeGreaterThan(0)
    for (const audit of audits) {
      expect(JSON.stringify(audit)).not.toMatch(/Sensitive launch body|Sensitive revised body|objectKey|signed\.invalid|asset-download-secret/i)
    }
  })

  it('signs only the authorized current binary object for exactly ten minutes without auditing secrets', async () => {
    const owner = await seedIdentity(['content.read', 'content.manage'])
    const reader = await seedIdentity(['content.read'], owner.tenantId)
    const outsider = await seedIdentity(['content.read', 'content.manage'])
    const uploadId = await seedCompletedUpload(owner, 'download.pdf')
    const binary = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'download-binary')
      .send({ kind: 'DOCUMENT', uploadId, title: 'Download document' }).expect(201)
    const text = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'download-text')
      .send({ kind: 'COPY', title: 'No download', body: 'Text only' }).expect(201)

    const persisted = await admin.contentAsset.findUniqueOrThrow({ where: { id: binary.body.id } })
    const currentObjectKey = `tenants/${owner.tenantId}/assets/${binary.body.id}/current.pdf`
    await admin.contentAssetVersion.create({ data: {
      tenantId: owner.tenantId, assetId: persisted.id, versionNumber: 2, title: 'Current binary', body: null,
      objectKey: currentObjectKey, mimeType: 'application/pdf', size: 11n, sha256: 'd'.repeat(64),
      createdById: owner.actorId,
    } })
    await admin.contentAsset.update({
      where: { id: persisted.id }, data: { currentVersionNumber: 2, version: { increment: 1 }, updatedById: owner.actorId },
    })

    await request(app.getHttpServer()).get(`/api/v1/assets/${binary.body.id}`)
      .set('Cookie', reader.cookie).expect(200)
    await request(app.getHttpServer()).get(`/api/v1/assets/${binary.body.id}/download`)
      .set('Cookie', reader.cookie).expect(403)
    const callsBefore = storage.downloadCalls.length
    const downloadedAt = Date.now()
    const download = await request(app.getHttpServer()).get(`/api/v1/assets/${binary.body.id}/download`)
      .set('Cookie', owner.cookie).expect(200)
    expect(download.body).toMatchObject({ url: expect.stringContaining('asset-download-secret'), expiresAt: expect.any(String) })
    expect(new Date(download.body.expiresAt).getTime()).toBeGreaterThanOrEqual(downloadedAt + 599_000)
    expect(new Date(download.body.expiresAt).getTime()).toBeLessThanOrEqual(downloadedAt + 601_000)
    expect(storage.downloadCalls.at(-1)).toEqual({
      key: currentObjectKey, expiresInSeconds: 600, tenantId: owner.tenantId,
    })
    await request(app.getHttpServer()).get(`/api/v1/assets/${text.body.id}/download`)
      .set('Cookie', owner.cookie).expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'ASSET_NOT_DOWNLOADABLE' }))
    await request(app.getHttpServer()).get(`/api/v1/assets/${binary.body.id}/download`)
      .set('Cookie', outsider.cookie).expect(404)
    expect(storage.downloadCalls).toHaveLength(callsBefore + 1)

    const audit = await admin.auditEvent.findFirstOrThrow({
      where: { tenantId: owner.tenantId, action: 'ASSET_DOWNLOAD_SIGNED', resourceId: binary.body.id },
      orderBy: { occurredAt: 'desc' },
    })
    expect(JSON.stringify(audit)).not.toMatch(/asset-download-secret|signed\.invalid|current\.pdf|objectKey/i)
  })

  it('回归：?disposition=inline 签发内联预览地址，省略/attachment 仍默认强制下载', async () => {
    // 此前 signDownload 无条件签 attachment——浏览器把预览用的 iframe/video/img 导航当成下载，
    // PDF 手册资产卡「点开就直接下载、没有内嵌预览」正是这里。这里锁死路由层把 query 转发给
    // storage.signDownload 的行为，防止再退化成硬编码 attachment。
    const owner = await seedIdentity(['content.read', 'content.manage'])
    const uploadId = await seedCompletedUpload(owner, 'preview.pdf')
    const created = await request(app.getHttpServer()).post('/api/v1/assets')
      .set('Cookie', owner.cookie).set('Idempotency-Key', 'download-disposition')
      .send({ kind: 'DOCUMENT', uploadId, title: 'Disposition document' }).expect(201)

    await request(app.getHttpServer()).get(`/api/v1/assets/${created.body.id}/download`)
      .set('Cookie', owner.cookie).expect(200)
    await request(app.getHttpServer()).get(`/api/v1/assets/${created.body.id}/download?disposition=inline`)
      .set('Cookie', owner.cookie).expect(200)
    await request(app.getHttpServer()).get(`/api/v1/assets/${created.body.id}/download?disposition=attachment`)
      .set('Cookie', owner.cookie).expect(200)
    await request(app.getHttpServer()).get(`/api/v1/assets/${created.body.id}/download?disposition=bogus`)
      .set('Cookie', owner.cookie).expect(400)

    // 省略 query 时 service.download() 的默认参数把它落实成 'attachment'（不是 undefined）——
    // 对存储层来说“默认下载”必须是一个显式值，而不是留空指望 provider 自己兜底。
    expect(storage.downloadDispositions.slice(-3)).toEqual(['attachment', 'inline', 'attachment'])
  })

  async function createFolder(owner: Identity, name: string, parentId: string | null, key: string) {
    return (await request(app.getHttpServer()).post('/api/v1/asset-folders')
      .set('Cookie', owner.cookie).set('Idempotency-Key', key)
      .send({ name, parentId }).expect(201)).body as { id: string; version: number }
  }

  async function archiveFolder(owner: Identity, id: string, version: number, key: string) {
    return request(app.getHttpServer()).delete(`/api/v1/asset-folders/${id}`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', key).send({ version }).expect(200)
  }

  async function seedIdentity(permissions: Permission[], tenantId?: string): Promise<Identity> {
    const suffix = randomUUID()
    const user = await admin.user.create({ data: {
      emailNormalized: `assets-api-${suffix}@aivoya.local`, displayName: 'Assets user',
    } })
    const tenant = tenantId
      ? await admin.tenant.findUniqueOrThrow({ where: { id: tenantId } })
      : await admin.tenant.create({ data: {
        slug: `assets-api-${suffix}`, name: 'Assets API', createdById: user.id,
      } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
    const role = await admin.role.create({ data: {
      tenantId: tenant.id, key: `assets-api-${suffix}`, name: 'Assets role',
    } })
    for (const key of ['content.read', 'content.manage'] as const) {
      await admin.permission.upsert({ where: { key }, update: {}, create: { key, description: key } })
    }
    if (permissions.length > 0) await admin.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })),
    })
    await admin.membershipRole.create({ data: {
      tenantId: tenant.id, membershipId: membership.id, roleId: role.id,
    } })
    const session = await app.get(SessionService).issue({
      userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false,
    })
    return { tenantId: tenant.id, actorId: user.id, cookie: `aivoya_session=${session.token}` }
  }

  async function seedProduct(owner: Identity) {
    return admin.product.create({ data: {
      tenantId: owner.tenantId, name: `Asset product ${randomUUID()}`,
      createdById: owner.actorId, updatedById: owner.actorId,
    } })
  }

  async function seedCompletedUpload(owner: Identity, originalName: string) {
    return (await admin.fileUpload.create({ data: {
      tenantId: owner.tenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${owner.tenantId}/uploads/${randomUUID()}/${originalName}`, originalName,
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
    S3_SIGNED_URL_TTL_SECONDS: '600',
  }, 'api')
}
