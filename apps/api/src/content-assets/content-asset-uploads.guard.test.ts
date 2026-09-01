import { type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { DesktopAccessTokenRepository } from '../auth/desktop/desktop-access-token.repository.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import type { SessionPrincipal } from '../auth/session-principal.js'
import { SessionService } from '../auth/session.service.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { RequestContextMiddleware } from '../common/request-context.middleware.js'
import { UploadsService } from '../uploads/uploads.service.js'
import { ContentAssetUploadsController } from './content-asset-uploads.controller.js'

const uploadId = '55555555-5555-4555-8555-555555555555'

describe('content asset upload real auth and permission guard chain', () => {
  let app: INestApplication
  const uploads = {
    create: vi.fn(async () => ({
      replayed: false,
      body: {
        uploadId,
        partSize: '5242880',
        partCount: 1,
        expiresAt: '2026-08-25T10:00:00.000Z',
      },
    })),
  }

  beforeAll(async () => {
    const sessions = {
      authenticate: vi.fn(async (token: string) => {
        if (token === 'content-session') return principal(['content.manage'])
        if (token === 'product-session') return principal(['product.manage'])
        return null
      }),
    }
    const module = await Test.createTestingModule({
      controllers: [ContentAssetUploadsController],
      providers: [
        SessionAuthGuard,
        AuthenticatedRequestContextGuard,
        PermissionGuard,
        { provide: SessionService, useValue: sessions },
        { provide: UploadsService, useValue: uploads },
        // SessionAuthGuard also depends on DesktopAccessTokenRepository (normally supplied by
        // AuthModule, which this handpicked provider list bypasses). Every request in this test
        // authenticates via cookie session, so the desktop-token path is never exercised; a stub
        // that fails loudly if it ever were called is enough, without touching the database.
        { provide: DesktopAccessTokenRepository, useValue: {
          resolve: async () => { throw new Error('unexpected desktop access token resolution') },
        } },
      ],
    })
      .overrideGuard(TenantGuard).useValue({ canActivate: () => true })
      .compile()
    app = module.createNestApplication({ logger: false })
    const contexts = new RequestContextMiddleware()
    app.use((req, res, next) => contexts.use(req, res, next))
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1')
    await app.init()
  })

  afterAll(async () => app?.close())

  it('rejects unauthenticated and product-only sessions but accepts content.manage', async () => {
    const body = { originalName: 'front.png', declaredMimeType: 'image/png', size: '128' }
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'no-session')
      .send(body)
      .expect(401)
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Cookie', 'aivoya_session=product-session')
      .set('Idempotency-Key', 'wrong-permission')
      .send(body)
      .expect(403)
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Cookie', 'aivoya_session=content-session')
      .set('Idempotency-Key', 'content-permission')
      .send(body)
      .expect(201)
  })
})

function principal(permissions: Array<'content.manage' | 'product.manage'>): SessionPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222',
    tenantId: '33333333-3333-4333-8333-333333333333',
    membershipId: '44444444-4444-4444-8444-444444444444',
    email: 'content-assets@aivoya.local',
    displayName: 'Content Assets User',
    locale: 'zh-CN',
    tenantSlug: 'content-assets',
    tenantName: 'Content Assets',
    tenantTimezone: 'Asia/Shanghai',
    tenantLocale: 'zh-CN',
    roles: ['content-manager'],
    permissions,
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  }
}
