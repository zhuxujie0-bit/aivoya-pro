import { randomUUID } from 'node:crypto'
import argon2 from 'argon2'
import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { NodeConfig } from '@aivoya/config'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../../app.module.js'
import { SessionRepository } from '../session.repository.js'
import { SessionService } from '../session.service.js'
import { digestSessionToken } from '../session-token.js'

const password = 'development-login-password'
const invalidCredentials = {
  code: 'AUTH_INVALID_CREDENTIALS',
}

function config(appEnv: NodeConfig['appEnv'], devLoginEnabled: boolean): NodeConfig {
  return {
    appEnv,
    nodeEnv: 'test',
    serviceName: 'api',
    port: 3355,
    appVersion: 'test',
    databaseUrl: 'postgresql://test:test@127.0.0.1:5432/test',
    redisUrl: 'redis://127.0.0.1:6379',
    webOrigin: 'http://127.0.0.1:3344',
    devLoginEnabled,
    trustProxy: false,
    logLevel: 'error',
    readinessRedisRequired: false,
    s3HealthUrl: undefined,
    mailpitHealthUrl: undefined,
    sentry: {
      dsn: undefined,
      environment: appEnv,
      release: 'test',
      tracesSampleRate: 0,
    },
  }
}

async function createApi(nodeConfig: NodeConfig): Promise<INestApplication> {
  const module = await Test.createTestingModule({
    imports: [AppModule.register(nodeConfig)],
  })
    .overrideProvider(SessionService)
    .useFactory({
      factory: (sessions: SessionRepository) => new SessionService(sessions),
      inject: [SessionRepository],
    })
    .compile()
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
  let productionApp: INestApplication
  let credentialHash: string

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    credentialHash = await argon2.hash(password, { type: argon2.argon2id })
    developmentApp = await createApi(config('development', true))
    productionApp = await createApi(config('production', false))
  })

  afterAll(async () => {
    await Promise.all([developmentApp?.close(), productionApp?.close()])
    await admin?.$disconnect()
  })

  async function createIdentity(options: {
    readonly userStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly tenantStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly membershipStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly memberships?: number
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
    return { user, memberships }
  }

  it('does not register the route in a production module graph', async () => {
    await request(productionApp.getHttpServer())
      .post('/api/v1/dev/login')
      .send({ email: 'missing@aivoya.local', password })
      .expect(404)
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
})
