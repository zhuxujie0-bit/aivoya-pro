import { type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { UploadsService } from '../uploads/uploads.service.js'
import { ContentAssetUploadsController } from './content-asset-uploads.controller.js'

const uploadId = '55555555-5555-4555-8555-555555555555'
const now = '2026-08-24T10:00:00.000Z'
const auth: AuthContext = {
  actorId: '11111111-1111-4111-8111-111111111111',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  membershipId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  permissions: ['content.manage'],
}

describe('content asset upload facade', () => {
  let app: INestApplication
  const uploads = {
    create: vi.fn(async () => ({
      replayed: false,
      body: { uploadId, partSize: '5242880', partCount: 1, expiresAt: now },
    })),
    signParts: vi.fn(async () => ({
      parts: [{ partNumber: 1, url: 'https://storage.invalid/part-1', expiresAt: now }],
    })),
    complete: vi.fn(async () => ({
      replayed: true,
      body: { id: uploadId, status: 'COMPLETED' },
    })),
    abort: vi.fn(async () => ({ replayed: false, body: null })),
    get: vi.fn(async () => ({ id: uploadId, status: 'COMPLETED' })),
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ContentAssetUploadsController],
      providers: [{ provide: UploadsService, useValue: uploads }],
    })
      .overrideGuard(SessionAuthGuard)
      .useValue({ canActivate: (context: { switchToHttp(): { getRequest(): Record<string, unknown> } }) => {
        const req = context.switchToHttp().getRequest()
        req.auth = auth
        req.requestId = 'upload-facade-request'
        return true
      } })
      .overrideGuard(AuthenticatedRequestContextGuard).useValue({ canActivate: () => true })
      .overrideGuard(TenantGuard).useValue({ canActivate: () => true })
      .overrideGuard(PermissionGuard).useValue({ canActivate: () => true })
      .compile()
    app = module.createNestApplication({ logger: false })
    app.setGlobalPrefix('api/v1')
    await app.init()
    await app.listen(0, '127.0.0.1')
  })

  afterAll(async () => app?.close())

  it('reuses UploadsService through dedicated content-assets routes and dedicated Location', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'content-upload-create')
      .send({ originalName: 'front.png', declaredMimeType: 'image/png', size: '128' })
      .expect(201)
    expect(created.headers.location).toBe(`/api/v1/content-assets/uploads/${uploadId}`)
    expect(uploads.create).toHaveBeenCalledWith(
      auth,
      'upload-facade-request',
      'content-upload-create',
      { originalName: 'front.png', declaredMimeType: 'image/png', size: '128' },
      expect.any(AbortSignal),
      'CONTENT_ASSET_WORKFLOW',
    )

    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/uploads/${uploadId}/parts`)
      .send({ partNumbers: [1] })
      .expect(200)
      .expect(({ body }) => expect(body.parts).toHaveLength(1))
    expect(uploads.signParts).toHaveBeenCalledWith(
      auth,
      'upload-facade-request',
      uploadId,
      [1],
      expect.any(AbortSignal),
      'CONTENT_ASSET_WORKFLOW',
    )

    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/uploads/${uploadId}/complete`)
      .set('Idempotency-Key', 'content-upload-complete')
      .send({ parts: [{ partNumber: 1, etag: 'etag-1' }] })
      .expect('Idempotency-Replayed', 'true')
      .expect(200)
    expect(uploads.complete).toHaveBeenCalledWith(
      auth,
      'upload-facade-request',
      'content-upload-complete',
      uploadId,
      { parts: [{ partNumber: 1, etag: 'etag-1' }] },
      expect.any(AbortSignal),
      'CONTENT_ASSET_WORKFLOW',
    )

    await request(app.getHttpServer())
      .get(`/api/v1/content-assets/uploads/${uploadId}`)
      .expect(200)
    expect(uploads.get).toHaveBeenCalledWith(
      auth,
      'upload-facade-request',
      uploadId,
      'CONTENT_ASSET_WORKFLOW',
    )

    await request(app.getHttpServer())
      .delete(`/api/v1/content-assets/uploads/${uploadId}`)
      .set('Idempotency-Key', 'content-upload-abort')
      .expect(204)
    expect(uploads.abort).toHaveBeenCalledWith(
      auth,
      'upload-facade-request',
      'content-upload-abort',
      uploadId,
      expect.any(AbortSignal),
      'CONTENT_ASSET_WORKFLOW',
    )
  })

  it('keeps the canonical upload schemas at the facade boundary', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'invalid')
      .send({ originalName: 'front.exe', declaredMimeType: 'image/png', size: 128 })
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'client-purpose-forbidden')
      .send({
        originalName: 'front.png',
        declaredMimeType: 'image/png',
        size: '128',
        purpose: 'GENERIC',
      })
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))

    await request(app.getHttpServer())
      .post(`/api/v1/content-assets/uploads/${uploadId}/parts`)
      .send({ partNumbers: [] })
      .expect(400)

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'not-an-image')
      .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: '128' })
      .expect(415)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'CONTENT_ASSET_IMAGE_TYPE_UNSUPPORTED' }))

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'image-at-limit')
      .send({ originalName: 'at-limit.png', declaredMimeType: 'image/png', size: String(60 * 1024 * 1024) })
      .expect(201)

    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'image-too-large')
      .send({ originalName: 'huge.png', declaredMimeType: 'image/png', size: String(60 * 1024 * 1024 + 1) })
      .expect(413)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'CONTENT_ASSET_IMAGE_TOO_LARGE' }))
  })
})
