import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { AppModule } from '../app.module.js'
import type { SessionPrincipal } from '../auth/session-principal.js'
import { SessionService } from '../auth/session.service.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { UploadsService } from '../uploads/uploads.service.js'

describe('content asset routes in the real AppModule guard chain', () => {
  let app: INestApplication
  const uploads = {
    create: vi.fn(async () => ({
      replayed: false,
      body: {
        uploadId: '55555555-5555-4555-8555-555555555555',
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
    const module = await Test.createTestingModule({ imports: [AppModule.register(config())] })
      .overrideProvider(SessionService).useValue(sessions)
      .overrideProvider(UploadsService).useValue(uploads)
      .overrideGuard(TenantGuard).useValue({ canActivate: () => true })
      .compile()
    app = module.createNestApplication({ logger: false })
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
  })

  afterAll(async () => app?.close())

  it('wires the facade with session and content.manage permission guards', async () => {
    const body = { originalName: 'front.png', declaredMimeType: 'image/png', size: '128' }
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Idempotency-Key', 'no-session')
      .send(body)
      .expect(401)
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Cookie', 'aivoya_session=product-session')
      .set('Idempotency-Key', 'product-only')
      .send(body)
      .expect(403)
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/uploads')
      .set('Cookie', 'aivoya_session=content-session')
      .set('Idempotency-Key', 'content-only')
      .send(body)
      .expect(201)
  })

  it('returns a specific 400 code before enqueue when DIGITAL_HUMAN configuration is missing', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/content-assets/generations')
      .set('Cookie', 'aivoya_session=content-session')
      .set('Idempotency-Key', 'digital-human-config-preflight')
      .send({
        productId: '55555555-5555-4555-8555-555555555555',
        sourceFileIds: ['66666666-6666-4666-8666-666666666666'],
        generationType: 'DIGITAL_HUMAN',
      })
      .expect(400)
      .expect(({ body }) => {
        if (body.code !== 'DIGITAL_HUMAN_LLM_NOT_CONFIGURED') {
          throw new Error(`unexpected error code: ${String(body.code)}`)
        }
      })
  })
})

function config(): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    LOG_LEVEL: 'error', PHASE_ONE_ENABLED: 'true', S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_REGION: 'us-east-1', S3_ACCESS_KEY_ID: 'test-access', S3_SECRET_ACCESS_KEY: 'test-secret',
    S3_BUCKET: 'aivoya-test', S3_FORCE_PATH_STYLE: 'true',
  }, 'api')
}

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
