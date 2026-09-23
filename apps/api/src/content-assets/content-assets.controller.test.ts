import { readFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import {
  CONTENT_ASSET_WORKFLOW_PORT,
  InMemoryContentAssetWorkflow,
} from './content-asset-workflow.port.js'
import { ContentAssetsController } from './content-assets.controller.js'
import { ContentAssetsService } from './content-assets.service.js'

const productId = '44444444-4444-4444-8444-444444444444'
const sourceId = '55555555-5555-4555-8555-555555555555'
const generationRequest = {
  productId,
  sourceFileIds: [sourceId],
  generationType: 'PRODUCT_MANUAL',
}
const auth: AuthContext = {
  actorId: '11111111-1111-4111-8111-111111111111',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  membershipId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  permissions: ['content.manage'],
}
const otherTenantAuth: AuthContext = {
  ...auth,
  actorId: '99999999-9999-4999-8999-999999999999',
  tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
}

describe('content assets HTTP contract', () => {
  let app: INestApplication
  const workflow = new InMemoryContentAssetWorkflow()

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ContentAssetsController],
      providers: [
        ContentAssetsService,
        { provide: CONTENT_ASSET_WORKFLOW_PORT, useValue: workflow },
      ],
    })
      .overrideGuard(SessionAuthGuard)
      .useValue({ canActivate: (context: { switchToHttp(): { getRequest(): Record<string, unknown> } }) => {
        const req = context.switchToHttp().getRequest()
        if ((req.headers as Record<string, string | undefined>)['x-test-auth'] !== 'yes') return false
        req.auth = (req.headers as Record<string, string | undefined>)['x-test-tenant'] === 'other'
          ? otherTenantAuth
          : auth
        req.requestId = 'http-request'
        return true
      } })
      .overrideGuard(AuthenticatedRequestContextGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TenantGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .compile()

    app = module.createNestApplication({ logger: false })
    app.setGlobalPrefix('api/v1')
    await app.init()
  })

  afterAll(async () => app?.close())

  it('requires authentication and accepts product file ids without browser tenant fields', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('Idempotency-Key', 'unauthenticated')
      .send(generationRequest)
      .expect(403)

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'tenant-in-body')
      .send({ ...generationRequest, tenantId: auth.tenantId })
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))
  })

  it('creates and replays a job with stable status and location routes', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'http-create')
      .send(generationRequest)
      .expect(202)

    expect(created.headers.location).toBe(`/api/v1/content-assets/jobs/${created.body.jobId}`)
    expect(created.body).toMatchObject({ status: 'ACCEPTED', artifacts: [] })

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'http-create')
      .send(generationRequest)
      .expect('Idempotency-Replayed', 'true')
      .expect(202)
      .expect(created.body)

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}`)
      .set('x-test-auth', 'yes')
      .expect('Cache-Control', 'no-store')
      .expect(200)
      .expect(created.body)
  })

  it('serves completed files through stable asset ids without exposing provider URLs', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'downloadable')
      .send(generationRequest)
      .expect(202)
    workflow.complete(created.body.jobId, { artifacts: [
      {
          artifactId: '70000000-0000-4000-8000-000000000001', kind: 'GENERATED_IMAGE', locale: null,
          filename: 'hero.png', mimeType: 'image/png', byteSize: '4',
        bytes: new Uint8Array([137, 80, 78, 71]),
      },
      {
        artifactId: '70000000-0000-4000-8000-000000000002', kind: 'PDF', locale: 'zh-CN', filename: 'brochure-zh-CN.pdf',
        mimeType: 'application/pdf', byteSize: '7', bytes: new TextEncoder().encode('%PDF zh'),
      },
      {
        artifactId: '70000000-0000-4000-8000-000000000003', kind: 'PDF', locale: 'en-US', filename: 'brochure-en-US.pdf',
        mimeType: 'application/pdf', byteSize: '7', bytes: new TextEncoder().encode('%PDF en'),
      },
      {
        artifactId: '70000000-0000-4000-8000-000000000004', kind: 'HTML', locale: 'zh-CN', filename: 'brochure-zh-CN.html',
        mimeType: 'text/html; charset=utf-8', byteSize: '15', bytes: new TextEncoder().encode('<html>zh</html>'),
      },
      {
        artifactId: '70000000-0000-4000-8000-000000000005', kind: 'HTML', locale: 'en-US', filename: 'brochure-en-US.html',
        mimeType: 'text/html; charset=utf-8', byteSize: '15', bytes: new TextEncoder().encode('<html>en</html>'),
      },
    ] })

    const status = await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}`)
      .set('x-test-auth', 'yes')
      .expect(200)
    expect(JSON.stringify(status.body)).not.toMatch(/provider|signed|temporaryUrl/iu)
    expect(status.body).toMatchObject({
      status: 'SUCCEEDED',
      artifacts: expect.arrayContaining([
        expect.objectContaining({
          artifactId: '70000000-0000-4000-8000-000000000003',
          contentPath: '/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000003/content',
        }),
      ]),
    })
    expect(status.body.artifacts.map(({ kind }: { kind: string }) => kind).sort())
      .toEqual(['GENERATED_IMAGE', 'HTML', 'HTML', 'PDF', 'PDF'])

    await request(app.getHttpServer())
      .get('/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000003/content')
      .set('x-test-auth', 'yes')
      .expect('Content-Type', /application\/pdf/iu)
      .expect('Content-Disposition', 'attachment; filename="brochure-en-US.pdf"')
      .expect(200)
      .expect(Buffer.from('%PDF en'))
  })

  it('streams only a tenant-owned poster for an allowed locale', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'poster-downloadable')
      .send({ ...generationRequest, generationType: 'POSTER' })
      .expect(202)
    workflow.complete(created.body.jobId, {
      artifacts: [
        {
          artifactId: '80000000-0000-4000-8000-000000000001', kind: 'PDF', locale: 'zh-CN',
          filename: 'brochure-zh-CN.pdf', mimeType: 'application/pdf', byteSize: '7',
          bytes: new TextEncoder().encode('%PDF zh'),
        },
        {
          artifactId: '80000000-0000-4000-8000-000000000002', kind: 'PDF', locale: 'en-US',
          filename: 'brochure-en-US.pdf', mimeType: 'application/pdf', byteSize: '7',
          bytes: new TextEncoder().encode('%PDF en'),
        },
      ],
      posterArtifacts: [
        {
          locale: 'zh-CN', filename: 'poster-zh-CN.png', byteSize: '4',
          bytes: new Uint8Array([137, 80, 78, 71]),
        },
        {
          locale: 'en-US', filename: 'poster-en-US.png', byteSize: '4',
          bytes: new Uint8Array([137, 80, 78, 71]),
        },
      ],
    })

    const status = await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}`)
      .set('x-test-auth', 'yes')
      .expect(200)
    expect(status.body.posterArtifacts).toEqual([
      { locale: 'zh-CN', filename: 'poster-zh-CN.png', byteSize: '4' },
      { locale: 'en-US', filename: 'poster-en-US.png', byteSize: '4' },
    ])
    expect(JSON.stringify(status.body.posterArtifacts)).not.toMatch(/objectKey|sha256/iu)

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}/poster/zh-CN`)
      .set('x-test-auth', 'yes')
      .expect('Content-Type', /image\/png/iu)
      .expect('Content-Disposition', 'inline; filename="poster-zh-CN.png"')
      .expect(200)
      .expect(Buffer.from([137, 80, 78, 71]))

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}/poster/fr-FR`)
      .set('x-test-auth', 'yes')
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}/poster/zh-CN`)
      .set('x-test-auth', 'yes')
      .set('x-test-tenant', 'other')
      .expect(404)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'CONTENT_ASSET_JOB_NOT_FOUND' }))
  })

  /**
   * 生成弹窗里的「海报预览」原先直接放 1–2 MB 的原图，会一行行慢慢画出来（2026-09-23 铭哥真机）。
   * ?w=960 返回缩小的 WebP 给预览用；「下载 PNG」不带参数，必须仍是原图。宽度只收白名单。
   */
  it('海报预览：白名单宽度返回大幅缩小的 WebP，其余宽度拒绝，不带参数仍是原图', async () => {
    const original = new Uint8Array(readFileSync(path.resolve(__dirname, '../../../web/public/content-poster-de.png')))
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'poster-preview-width')
      .send({ ...generationRequest, generationType: 'POSTER' })
      .expect(202)
    workflow.complete(created.body.jobId, {
      artifacts: [
        {
          artifactId: '80000000-0000-4000-8000-000000000011', kind: 'PDF', locale: 'zh-CN',
          filename: 'brochure-zh-CN.pdf', mimeType: 'application/pdf', byteSize: '7',
          bytes: new TextEncoder().encode('%PDF zh'),
        },
        {
          artifactId: '80000000-0000-4000-8000-000000000012', kind: 'PDF', locale: 'en-US',
          filename: 'brochure-en-US.pdf', mimeType: 'application/pdf', byteSize: '7',
          bytes: new TextEncoder().encode('%PDF en'),
        },
      ],
      posterArtifacts: [
        { locale: 'zh-CN', filename: 'poster-zh-CN.png', byteSize: String(original.byteLength), bytes: original },
        { locale: 'en-US', filename: 'poster-en-US.png', byteSize: String(original.byteLength), bytes: original },
      ],
    })
    const posterPath = `/api/v1/content-assets/jobs/${created.body.jobId}/poster/en-US`

    const preview = await request(app.getHttpServer())
      .get(`${posterPath}?w=960`)
      .set('x-test-auth', 'yes')
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => done(null, Buffer.concat(chunks)))
      })
      .expect(200)
      .expect('Content-Type', /image\/webp/iu)
    const meta = await sharp(preview.body as Buffer).metadata()
    expect(meta.format).toBe('webp')
    expect(meta.width).toBeLessThanOrEqual(960)
    // 实测：这张 800 宽的夹具在 q80 下 1610 KB → 191 KB（8.4 倍，它比 960 窄，只转格式不缩尺寸）；
    // 真实生成的 1024 宽海报约 3 MB → 213 KB（14 倍）。预览是会被仔细看的画面，质量保持 80，
    // 不为了凑倍数去降画质——这里守的是「至少缩小 5 倍」这条有意义的下限。
    expect((preview.body as Buffer).byteLength * 5).toBeLessThan(original.byteLength)

    // 宽度直接决定服务端的缩放开销，不能让请求方任意指定。
    await request(app.getHttpServer())
      .get(`${posterPath}?w=4000`)
      .set('x-test-auth', 'yes')
      .expect(400)

    // 下载链接不带参数：拿到的必须是原图 PNG，一个字节都不能变。
    await request(app.getHttpServer())
      .get(posterPath)
      .set('x-test-auth', 'yes')
      .expect('Content-Type', /image\/png/iu)
      .expect(200)
      .expect(Buffer.from(original))
  })

  it('cancels a running job, is idempotent once terminal, and 404s for another tenant', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('x-test-auth', 'yes')
      .set('Idempotency-Key', 'cancellable')
      .send(generationRequest)
      .expect(202)
    expect(created.body.status).toBe('ACCEPTED')

    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/content-assets/jobs/${created.body.jobId}/cancel`)
      .set('x-test-auth', 'yes')
      .expect(200)
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', errorCode: 'CANCELLED_BY_USER' })

    // Idempotent: cancelling an already-terminal job is a no-op, not an error.
    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/jobs/${created.body.jobId}/cancel`)
      .set('x-test-auth', 'yes')
      .expect(200)
      .expect(cancelled.body)

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/jobs/${created.body.jobId}`)
      .set('x-test-auth', 'yes')
      .expect(200)
      .expect(cancelled.body)

    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/jobs/${created.body.jobId}/cancel`)
      .set('x-test-auth', 'yes')
      .set('x-test-tenant', 'other')
      .expect(404)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'CONTENT_ASSET_JOB_NOT_FOUND' }))

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/jobs/not-a-uuid/cancel')
      .set('x-test-auth', 'yes')
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))
  })
})
