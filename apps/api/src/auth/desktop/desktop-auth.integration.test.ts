import { randomUUID } from 'node:crypto'
import { Logger, type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { DesktopSessionResponseSchema } from '@aivoya/contracts'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import argon2 from 'argon2'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../app.module.js'

function config(): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false', LOG_LEVEL: 'error',
  }, 'api')
}

describe('desktop authentication', () => {
  const admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  let app: INestApplication
  let credentials: { email: string; password: string; tenantSlug: string; remember: boolean }

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const suffix = randomUUID()
    const password = `desktop-${suffix}-password`
    const email = `desktop-${suffix}@aivoya.local`
    const user = await admin.user.create({
      data: {
        emailNormalized: email,
        displayName: 'Desktop User',
        credentialHash: await argon2.hash(password, { type: argon2.argon2id }),
      },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `desktop-${suffix}`, name: 'Desktop Tenant', createdById: user.id },
    })
    await admin.membership.create({ data: { userId: user.id, tenantId: tenant.id } })
    credentials = { email, password, tenantSlug: tenant.slug, remember: true }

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
    vi.restoreAllMocks()
    await app?.close()
    await admin.$disconnect()
  })

  it('issues short access, rotates refresh, and revokes desktop credentials', async () => {
    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/desktop/login')
      .send(credentials)
      .expect(201)
    const login = DesktopSessionResponseSchema.parse(loginResponse.body)
    expect(new Date(login.accessExpiresAt).getTime() - Date.now()).toBeLessThanOrEqual(15 * 60 * 1_000)

    await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${login.accessToken}`)
      .expect(200)

    const refreshResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/desktop/refresh')
      .send({ refreshToken: login.refreshToken })
      .expect(201)
    const refreshed = DesktopSessionResponseSchema.parse(refreshResponse.body)
    expect(refreshed.accessToken).not.toBe(login.accessToken)
    expect(refreshed.refreshToken).not.toBe(login.refreshToken)

    await request(app.getHttpServer())
      .post('/api/v1/auth/desktop/refresh')
      .send({ refreshToken: login.refreshToken })
      .expect(401)
    await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${login.accessToken}`)
      .expect(401)

    await request(app.getHttpServer())
      .post('/api/v1/auth/desktop/logout')
      .send({ refreshToken: refreshed.refreshToken })
      .expect(204)
    await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${refreshed.accessToken}`)
      .expect(401)
  })

  it('rejects malformed bearer credentials instead of falling back to cookies', async () => {
    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/desktop/login')
      .send(credentials)
      .expect(201)
    const login = DesktopSessionResponseSchema.parse(loginResponse.body)

    await request(app.getHttpServer()).get('/api/v1/me')
      .set('Authorization', `bearer ${login.accessToken}`)
      .expect(401)
    await request(app.getHttpServer()).get('/api/v1/me')
      .set('Authorization', `Bearer ${login.accessToken} extra`)
      .expect(401)
  })

  it('keeps the desktop token table private from the app runtime role', async () => {
    const appDatabase = createDatabaseClient(getPostgres16Fixture().urls.app)
    try {
      await expect(appDatabase.desktopAccessToken.count()).rejects.toThrow(/permission denied/)
      const privileges = await admin.$queryRaw<Array<{
        issue: boolean
        revoke: boolean
        tableSelect: boolean
      }>>`
        SELECT
          has_function_privilege(
            'aivoya_app',
            'app_private.issue_desktop_access_token(bytea, uuid, timestamptz)',
            'EXECUTE'
          ) AS issue,
          has_function_privilege(
            'aivoya_app',
            'app_private.revoke_desktop_access_tokens(uuid)',
            'EXECUTE'
          ) AS revoke,
          has_table_privilege('aivoya_app', 'desktop_access_tokens', 'SELECT') AS "tableSelect"
      `
      expect(privileges).toEqual([{ issue: true, revoke: true, tableSelect: false }])
    } finally {
      await appDatabase.$disconnect()
    }
  })
})
