import { type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { ProductsController } from './products.controller.js'
import { ProductsService } from './products.service.js'

const auth: AuthContext = {
  actorId: '11111111-1111-4111-8111-111111111111',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  membershipId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  permissions: ['product.read'],
}
const productId = '44444444-4444-4444-8444-444444444444'
const jobId = '55555555-5555-4555-8555-555555555555'
const assetSha256 = 'a'.repeat(64)

describe('product evidence asset HTTP contract', () => {
  let app: INestApplication
  const service = {
    getEvidenceAsset: vi.fn(async () => ({ bytes: Uint8Array.of(0xff, 0xd8, 0xff), contentType: 'image/jpeg' as const })),
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [{ provide: ProductsService, useValue: service }],
    })
      .overrideGuard(SessionAuthGuard)
      .useValue({ canActivate: (context: { switchToHttp(): { getRequest(): Record<string, unknown> } }) => {
        const req = context.switchToHttp().getRequest()
        req.auth = auth
        req.requestId = 'asset-http-request'
        return true
      } })
      .overrideGuard(AuthenticatedRequestContextGuard).useValue({ canActivate: () => true })
      .overrideGuard(TenantGuard).useValue({ canActivate: () => true })
      .overrideGuard(PermissionGuard).useValue({ canActivate: () => true })
      .compile()
    app = module.createNestApplication({ logger: false })
    app.setGlobalPrefix('api/v1')
    await app.init()
  })

  afterAll(async () => app?.close())

  it('serves referenced visual assets with private cache and safe inline image headers', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/products/${productId}/parse-jobs/${jobId}/evidence-assets/${assetSha256}/content`)
      .expect('Content-Type', /image\/jpeg/iu)
      .expect('Content-Disposition', 'inline')
      .expect('Cache-Control', 'private, max-age=300, immutable')
      .expect('X-Content-Type-Options', 'nosniff')
      .expect(200)
      .expect(Buffer.from([0xff, 0xd8, 0xff]))

    expect(service.getEvidenceAsset).toHaveBeenCalledWith(
      auth, 'asset-http-request', productId, jobId, assetSha256, expect.any(AbortSignal),
    )
  })

  it('rejects malformed asset hashes before invoking the service', async () => {
    service.getEvidenceAsset.mockClear()
    await request(app.getHttpServer())
      .get(`/api/v1/products/${productId}/parse-jobs/${jobId}/evidence-assets/not-a-sha/content`)
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'VALIDATION_FAILED' }))
    expect(service.getEvidenceAsset).not.toHaveBeenCalled()
  })
})
