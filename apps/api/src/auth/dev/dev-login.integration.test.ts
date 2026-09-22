import { randomUUID } from 'node:crypto'
import argon2 from 'argon2'
import { Logger, type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createDatabaseClient, SecurityEventService } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../app.module.js'
import { digestSessionToken } from '../session-token.js'

const password = 'development-login-password'
const invalidCredentials = {
  code: 'AUTH_INVALID_CREDENTIALS',
}
const authLoginKeyPrefix = `aivoya:test:dev-login:${randomUUID()}`

function config(appEnv: NodeConfig['appEnv'], devLoginEnabled: boolean): NodeConfig {
  const loaded = loadNodeConfig({
    NODE_ENV: 'test',
    APP_ENV: appEnv,
    APP_VERSION: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: String(devLoginEnabled),
    LOG_LEVEL: 'error',
  }, 'api')
  return {
    ...loaded,
    authLoginAbuse: {
      ...loaded.authLoginAbuse,
      keyPrefix: authLoginKeyPrefix,
      ipShortMaxAttempts: 10_000,
      ipLongMaxAttempts: 100_000,
    },
  }
}

async function createApi(
  nodeConfig: NodeConfig,
  securityEvents?: { readonly record: ReturnType<typeof vi.fn> },
): Promise<INestApplication> {
  const builder = Test.createTestingModule({
    imports: [AppModule.register(nodeConfig)],
  })
  if (securityEvents) builder.overrideProvider(SecurityEventService).useValue(securityEvents)
  const module = await builder.compile()
  const app = module.createNestApplication()
  app.use(cookieParser())
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  })
  await app.init()
  return app
}

describe('development login', () => {
  let admin: ReturnType<typeof createDatabaseClient>
  let developmentApp: INestApplication
  let failingSinkApp: INestApplication
  let productionApp: INestApplication
  let credentialHash: string
  const failingSink = { record: vi.fn().mockRejectedValue(new Error('sink unavailable')) }

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    credentialHash = await argon2.hash(password, { type: argon2.argon2id })
    developmentApp = await createApi(config('development', true))
    failingSinkApp = await createApi(config('development', true), failingSink)
    productionApp = await createApi(config('production', false))
  })

  afterAll(async () => {
    await Promise.all([developmentApp?.close(), failingSinkApp?.close(), productionApp?.close()])
    await admin?.$disconnect()
  })

  async function createIdentity(options: {
    readonly userStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly tenantStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly membershipStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly memberships?: number
    readonly formalCredential?: boolean
  } = {}) {
    const suffix = randomUUID()
    const user = await admin.user.create({
      data: {
        emailNormalized: `dev-login-${suffix}@aivoya.local`,
        displayName: 'Dev Login',
        status: options.userStatus ?? 'ACTIVE',
        devCredentialHash: credentialHash,
      },
    })
    const memberships = await Promise.all(
      Array.from({ length: options.memberships ?? 1 }, async (_, index) => {
        const tenant = await admin.tenant.create({
          data: {
            slug: `dev-login-${suffix}-${index}`,
            name: `Dev Login ${index}`,
            status: options.tenantStatus ?? 'ACTIVE',
            createdById: user.id,
          },
        })
        const membership = await admin.membership.create({
          data: {
            userId: user.id,
            tenantId: tenant.id,
            status: options.membershipStatus ?? 'ACTIVE',
          },
        })
        return { membership, tenant }
      }),
    )
    if (options.formalCredential) {
      await admin.passwordCredential.create({
        data: { userId: user.id, passwordHash: credentialHash },
      })
    }
    return { user, memberships }
  }

  it('does not register the route in a production module graph', async () => {
    await request(productionApp.getHttpServer())
      .post('/api/v1/dev/login')
      .send({ email: 'missing@aivoya.local', password })
      .expect(404)
  })

  it('registers the real password login route in production', async () => {
    const identity = await createIdentity({ formalCredential: true })

    const response = await request(productionApp.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password, remember: false })
      .expect(200)

    expect(response.headers['set-cookie']?.[0]).toMatch(/^aivoya_session=/)
  })

  it('does not use the development credential for the formal production login', async () => {
    const identity = await createIdentity()

    await request(productionApp.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password })
      .expect(401)
      .expect(invalidCredentials)
  })

  it.each([
    { email: 'not-an-email', password },
    { email: 'valid@aivoya.local', password: 'too-short' },
    { email: 'valid@aivoya.local', password, unexpected: true },
  ])('rejects malformed and extra-field login bodies with 400: %o', async (body) => {
    await request(developmentApp.getHttpServer())
      .post('/api/v1/dev/login')
      .send(body)
      .expect(400)
  })

  it('returns the same invalid-credential response for an absent user and wrong password', async () => {
    const identity = await createIdentity()
    const requestId = randomUUID()
    const rawPassword = `wrong-password-${randomUUID()}`
    const absent = await request(developmentApp.getHttpServer())
      .post('/api/v1/dev/login')
      .set('X-Request-ID', requestId)
      .set('User-Agent', 'audit-security-test')
      .send({ email: 'absent@aivoya.local', password: rawPassword })
      .expect(401)
    const wrongPassword = await request(developmentApp.getHttpServer())
      .post('/api/v1/dev/login')
      .send({ email: identity.user.emailNormalized, password: 'wrong-password' })
      .expect(401)

    expect(absent.body).toEqual(invalidCredentials)
    expect(wrongPassword.body).toEqual(absent.body)
    await expect(admin.securityEvent.findFirst({ where: { requestId } }))
      .resolves.toMatchObject({
        type: 'LOGIN_FAILED',
        outcome: 'DENIED',
        details: { reason: 'INVALID_CREDENTIALS' },
        ipHash: expect.any(Uint8Array),
        userAgentHash: expect.any(Uint8Array),
      })
    const event = await admin.securityEvent.findFirstOrThrow({ where: { requestId } })
    expect(JSON.stringify(event.details)).not.toContain(rawPassword)
    expect(JSON.stringify(event.details)).not.toContain('absent@aivoya.local')
  })

  it('requires a tenant slug when multiple active memberships exist', async () => {
    const identity = await createIdentity({ memberships: 2 })

    await request(developmentApp.getHttpServer())
      .post('/api/v1/dev/login')
      .send({ email: identity.user.emailNormalized, password })
      .expect(409)
      .expect({ code: 'AUTH_TENANT_REQUIRED' })
  })

  it.each([
    [{ userStatus: 'SUSPENDED' }],
    [{ tenantStatus: 'SUSPENDED' }],
    [{ membershipStatus: 'SUSPENDED' }],
  ] as const)('returns invalid credentials for suspended identities: %o', async (options) => {
    const identity = await createIdentity(options)

    const response = await request(developmentApp.getHttpServer())
      .post('/api/v1/dev/login')
      .send({ email: identity.user.emailNormalized, password })
      .expect(401)

    expect(response.body).toEqual(invalidCredentials)
  })

  it('issues a digest-only selected-tenant session through the development cookie', async () => {
    const identity = await createIdentity({ memberships: 2 })
    const selected = identity.memberships[1]!
    const requestId = randomUUID()

    const response = await request(developmentApp.getHttpServer())
      .post('/api/v1/dev/login')
      .set('X-Request-ID', requestId)
      .send({
        email: identity.user.emailNormalized,
        password,
        tenantSlug: selected.tenant.slug,
        remember: true,
      })
      .expect(204)

    expect(response.text).toBe('')
    const cookie = response.headers['set-cookie']?.[0]
    expect(cookie).toMatch(/^aivoya_session=/)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Path=/')

    const token = cookie?.match(/^aivoya_session=([^;]+)/)?.[1]
    expect(token).toBeDefined()
    const session = await admin.session.findUniqueOrThrow({
      where: { tokenHash: digestSessionToken(token!) },
    })
    expect(session).toMatchObject({
      userId: identity.user.id,
      tenantId: selected.tenant.id,
      membershipId: selected.membership.id,
    })
    expect(session.tokenHash).toHaveLength(32)
    expect(Buffer.from(session.tokenHash).equals(Buffer.from(token!, 'utf8'))).toBe(false)
    await expect(admin.securityEvent.findFirst({ where: { requestId } }))
      .resolves.toMatchObject({
        type: 'LOGIN_SUCCEEDED',
        outcome: 'SUCCESS',
        actorUserId: identity.user.id,
        tenantHint: selected.tenant.id,
        details: {},
      })
  })

  it('keeps invalid credentials at 401 when the security sink fails', async () => {
    const loggerError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    failingSink.record.mockClear()
    const requestId = randomUUID()

    await request(failingSinkApp.getHttpServer())
      .post('/api/v1/dev/login')
      .set('X-Request-ID', requestId)
      .send({ email: 'absent@aivoya.local', password })
      .expect(401)
      .expect(invalidCredentials)

    expect(failingSink.record).toHaveBeenCalledWith(expect.objectContaining({
      type: 'LOGIN_FAILED', outcome: 'DENIED', requestId,
    }))
    expect(loggerError).toHaveBeenCalledWith('SECURITY_EVENT_RECORD_FAILED')
    loggerError.mockRestore()
  })

  it('keeps a successfully issued login at 204 when the security sink fails', async () => {
    const loggerError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    failingSink.record.mockClear()
    const identity = await createIdentity()
    const requestId = randomUUID()

    const response = await request(failingSinkApp.getHttpServer())
      .post('/api/v1/dev/login')
      .set('X-Request-ID', requestId)
      .send({ email: identity.user.emailNormalized, password })
      .expect(204)
    const token = response.headers['set-cookie']?.[0]?.match(/^aivoya_session=([^;]+)/)?.[1]

    expect(token).toBeDefined()
    await expect(admin.session.findUnique({ where: { tokenHash: digestSessionToken(token!) } }))
      .resolves.toMatchObject({ userId: identity.user.id, revokedAt: null })
    expect(failingSink.record).toHaveBeenCalledWith(expect.objectContaining({
      type: 'LOGIN_SUCCEEDED', outcome: 'SUCCESS', requestId,
    }))
    expect(loggerError).toHaveBeenCalledWith('SECURITY_EVENT_RECORD_FAILED')
    loggerError.mockRestore()
  })
})
