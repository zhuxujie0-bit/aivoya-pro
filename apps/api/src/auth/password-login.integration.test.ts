import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import argon2 from 'argon2'
import { Logger, type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createDatabaseClient, SecurityEventService } from '@aivoya/database'
import { getPostgres16Fixture, type Postgres16FixtureUrls } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import { Client } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../app.module.js'
import { PasswordLoginService } from './password-login.service.js'

const password = 'formal-login-password'
const invalidCredentials = { code: 'AUTH_INVALID_CREDENTIALS' }
const authLoginKeyPrefix = `aivoya:test:formal-login:${randomUUID()}`

function config(appEnv: NodeConfig['appEnv']): NodeConfig {
  const loaded = loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: appEnv, APP_VERSION: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false', LOG_LEVEL: 'error',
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
  const builder = Test.createTestingModule({ imports: [AppModule.register(nodeConfig)] })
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

describe('formal password login', () => {
  let admin: ReturnType<typeof createDatabaseClient>
  let fixtureUrls: Postgres16FixtureUrls
  let app: INestApplication
  let failingSinkApp: INestApplication
  const failingSink = { record: vi.fn().mockRejectedValue(new Error('sink unavailable')) }

  beforeAll(async () => {
    fixtureUrls = getPostgres16Fixture().urls
    admin = createDatabaseClient(fixtureUrls.admin)
    app = await createApi(config('production'))
    failingSinkApp = await createApi(config('production'), failingSink)
  })

  afterAll(async () => {
    await Promise.all([app?.close(), failingSinkApp?.close()])
    await admin?.$disconnect()
  })

  async function createIdentity(options: {
    readonly userStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly tenantStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly membershipStatus?: 'ACTIVE' | 'SUSPENDED'
    readonly memberships?: number
    readonly formalCredential?: boolean
    readonly devCredential?: boolean
  } = {}) {
    const suffix = randomUUID()
    const hash = await argon2.hash(password, { type: argon2.argon2id })
    const user = await admin.user.create({
      data: {
        emailNormalized: `formal-login-${suffix}@aivoya.local`,
        displayName: 'Formal Login',
        status: options.userStatus ?? 'ACTIVE',
        ...(options.devCredential ? { devCredentialHash: hash } : {}),
      },
    })
    const memberships = await Promise.all(
      Array.from({ length: options.memberships ?? 1 }, async (_, index) => {
        const tenant = await admin.tenant.create({
          data: {
            slug: `formal-login-${suffix}-${index}`,
            name: `Formal Login ${index}`,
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
    if (options.formalCredential !== false) {
      await admin.passwordCredential.create({ data: { userId: user.id, passwordHash: hash } })
    }
    return { user, memberships }
  }

  it('accepts only PasswordCredential, not devCredentialHash', async () => {
    const devOnly = await createIdentity({ formalCredential: false, devCredential: true })
    const formal = await createIdentity()

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: devOnly.user.emailNormalized, password })
      .expect(401)
      .expect(invalidCredentials)
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: formal.user.emailNormalized, password })
      .expect(204)
  })

  it('challenges a new remembered browser once, then trusts it for the same account', async () => {
    const identity = await createIdentity()
    const browser = request.agent(app.getHttpServer())
    const intent = await browser
      .post('/api/v1/auth/login-intent')
      .send({ email: identity.user.emailNormalized, remember: true })
      .expect(200)
    expect(intent.body).toEqual({ challengeRequired: true, challengeId: expect.any(String) })
    const verification = await browser
      .post('/api/v1/auth/human-verification')
      .send({ email: identity.user.emailNormalized, challengeId: intent.body.challengeId })
      .expect(200)
    const response = await browser
      .post('/api/v1/auth/login')
      .send({
        email: identity.user.emailNormalized,
        password,
        remember: true,
        humanVerificationProof: verification.body.proof,
      })
      .expect(204)

    expect(response.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringMatching(/^aivoya_session=/),
      expect.stringMatching(/^aivoya_trusted_device=/),
    ]))
    await browser.get('/api/v1/me').expect(200)
    await browser.post('/api/v1/auth/login-intent')
      .send({ email: identity.user.emailNormalized, remember: true })
      .expect(200)
      .expect({ challengeRequired: false })
    await browser.post('/api/v1/auth/login-intent')
      .send({ email: 'other@example.com', remember: true })
      .expect(200)
      .expect((otherIntent) => {
        expect(otherIntent.body).toEqual({ challengeRequired: true, challengeId: expect.any(String) })
      })
  })

  it('requires verification before the third failed credential attempt and resets after success', async () => {
    const identity = await createIdentity()
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await request(app.getHttpServer()).post('/api/v1/auth/login')
        .send({ email: identity.user.emailNormalized, password: 'wrong-formal-password' })
        .expect(401)
    }
    const intent = await request(app.getHttpServer()).post('/api/v1/auth/login-intent')
      .send({ email: identity.user.emailNormalized, remember: false })
      .expect(200)
    expect(intent.body).toEqual({ challengeRequired: true, challengeId: expect.any(String) })
    const verification = await request(app.getHttpServer()).post('/api/v1/auth/human-verification')
      .send({ email: identity.user.emailNormalized, challengeId: intent.body.challengeId })
      .expect(200)
    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password, humanVerificationProof: verification.body.proof })
      .expect(204)
    await request(app.getHttpServer()).post('/api/v1/auth/login-intent')
      .send({ email: identity.user.emailNormalized, remember: false })
      .expect(200)
      .expect({ challengeRequired: false })
  })

  it('uses one 401 code for absent user, wrong password, and missing credential', async () => {
    const identity = await createIdentity()
    const devOnly = await createIdentity({ formalCredential: false, devCredential: true })
    const bodies = await Promise.all([
      request(app.getHttpServer()).post('/api/v1/auth/login')
        .send({ email: 'absent@aivoya.local', password: `wrong-${randomUUID()}` }),
      request(app.getHttpServer()).post('/api/v1/auth/login')
        .send({ email: identity.user.emailNormalized, password: 'wrong-formal-password' }),
      request(app.getHttpServer()).post('/api/v1/auth/login')
        .send({ email: devOnly.user.emailNormalized, password }),
    ])
    for (const response of bodies) expect(response.status).toBe(401)
    expect(bodies.map((response) => response.body)).toEqual([invalidCredentials, invalidCredentials, invalidCredentials])
  })

  it('requires and honors tenantSlug without fallback', async () => {
    const identity = await createIdentity({ memberships: 2 })
    const selected = identity.memberships[1]!

    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password })
      .expect(409)
      .expect({ code: 'AUTH_TENANT_REQUIRED' })

    const selectedResponse = await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password, tenantSlug: selected.tenant.slug })
      .expect(204)
    const token = selectedResponse.headers['set-cookie']?.[0]?.match(/^aivoya_session=([^;]+)/)?.[1]
    await expect(admin.session.findFirst({ where: { userId: identity.user.id, tenantId: selected.tenant.id } }))
      .resolves.toMatchObject({ tenantId: selected.tenant.id })
    expect(token).toBeDefined()

    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password, tenantSlug: 'not-a-member' })
      .expect(401)
      .expect(invalidCredentials)
  })

  it.each([
    [{ userStatus: 'SUSPENDED' }],
    [{ tenantStatus: 'SUSPENDED' }],
    [{ membershipStatus: 'SUSPENDED' }],
  ] as const)('rejects inactive formal identities: %o', async (options) => {
    const identity = await createIdentity(options)
    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password })
      .expect(401)
      .expect(invalidCredentials)
  })

  it('records redacted success and failure security events', async () => {
    const identity = await createIdentity()
    const successRequestId = randomUUID()
    const failedRequestId = randomUUID()
    const rawPassword = 'wrong-password-that-must-not-be-stored'
    const success = await request(app.getHttpServer()).post('/api/v1/auth/login')
      .set('X-Request-ID', successRequestId).set('User-Agent', 'formal-login-security-test')
      .send({ email: identity.user.emailNormalized, password }).expect(204)
    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .set('X-Request-ID', failedRequestId)
      .send({ email: identity.user.emailNormalized, password: rawPassword }).expect(401)

    const events = await admin.securityEvent.findMany({
      where: { requestId: { in: [successRequestId, failedRequestId] } },
    })
    const successEvent = events.find((event) => event.requestId === successRequestId)
    const failedEvent = events.find((event) => event.requestId === failedRequestId)
    expect(successEvent).toEqual(expect.objectContaining({
      type: 'LOGIN_SUCCEEDED', outcome: 'SUCCESS', actorUserId: identity.user.id,
      tenantHint: identity.memberships[0]!.tenant.id, details: {},
    }))
    expect(failedEvent).toEqual(expect.objectContaining({
      type: 'LOGIN_FAILED', outcome: 'DENIED', requestId: failedRequestId,
      details: { reason: 'INVALID_CREDENTIALS' },
    }))
    const failedEventJson = JSON.stringify(failedEvent)
    expect(failedEventJson).not.toContain(identity.user.emailNormalized)
    expect(failedEventJson).not.toContain(rawPassword)
    expect(failedEventJson).not.toMatch(/cookie|password|token/i)
    expect(JSON.stringify(successEvent)).not.toContain(success.headers['set-cookie']?.[0]?.split(';')[0])
  })

  it('keeps the migration from promoting development credentials into formal credentials', async () => {
    const migration = await readFile(new URL(
      '../../../../packages/database/prisma/migrations/20260819120000_password_credentials/migration.sql',
      import.meta.url,
    ), 'utf8')

    expect(migration).toMatch(/CREATE TABLE "password_credentials"/)
    expect(migration).not.toMatch(/dev_credential_hash/i)
    expect(migration).not.toMatch(/INSERT\s+INTO\s+["']?password_credentials/i)
  })

  it('does not change auth results when the security sink fails', async () => {
    const loggerError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const identity = await createIdentity()
    failingSink.record.mockClear()

    await request(failingSinkApp.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: identity.user.emailNormalized, password }).expect(204)
    await request(failingSinkApp.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: 'absent@aivoya.local', password }).expect(401).expect(invalidCredentials)

    expect(failingSink.record).toHaveBeenCalledTimes(2)
    expect(loggerError).toHaveBeenCalledWith('SECURITY_EVENT_RECORD_FAILED')
    loggerError.mockRestore()
  })

  it('exposes the formal resolver to app runtime but not worker runtime', async () => {
    const rows = await admin.$queryRaw<Array<{
      appResolver: boolean
      workerResolver: boolean
      rowSecurity: boolean
      forceRowSecurity: boolean
    }>>`
      SELECT
        has_function_privilege('aivoya_app', 'app_private.resolve_password_login_identity(text)', 'EXECUTE') AS "appResolver",
        has_function_privilege('aivoya_worker', 'app_private.resolve_password_login_identity(text)', 'EXECUTE') AS "workerResolver",
        c.relrowsecurity AS "rowSecurity",
        c.relforcerowsecurity AS "forceRowSecurity"
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'password_credentials'
    `
    expect(rows).toEqual([{ appResolver: true, workerResolver: false, rowSecurity: true, forceRowSecurity: true }])

    const resolverMetadata = await admin.$queryRaw<Array<{
      owner: string
      securityDefiner: boolean
      config: string[] | null
    }>>`
      SELECT
        pg_get_userbyid(p.proowner) AS "owner",
        p.prosecdef AS "securityDefiner",
        p.proconfig AS "config"
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app_private'
        AND p.proname = 'resolve_password_login_identity'
        AND pg_get_function_identity_arguments(p.oid) = 'p_email text'
    `
    expect(resolverMetadata).toEqual([{
      owner: 'aivoya_auth_definer',
      securityDefiner: true,
      config: ['search_path=pg_catalog, public, app_private'],
    }])
  })

  it('allows migrator owner provisioning and denies direct app/worker credential table access', async () => {
    const user = await admin.user.create({
      data: {
        emailNormalized: `credential-owner-${randomUUID()}@aivoya.local`,
        displayName: 'Credential Owner Test',
      },
    })
    const directWriteUsers = await Promise.all([
      admin.user.create({
        data: {
          emailNormalized: `credential-app-${randomUUID()}@aivoya.local`,
          displayName: 'Credential App Write Test',
        },
      }),
      admin.user.create({
        data: {
          emailNormalized: `credential-worker-${randomUUID()}@aivoya.local`,
          displayName: 'Credential Worker Write Test',
        },
      }),
    ])
    const migrator = new Client({ connectionString: fixtureUrls.migrator })
    const appClient = new Client({ connectionString: fixtureUrls.app })
    const worker = new Client({ connectionString: fixtureUrls.worker })
    await Promise.all([migrator.connect(), appClient.connect(), worker.connect()])
    try {
      await migrator.query('BEGIN')
      await migrator.query('SET LOCAL ROLE aivoya_owner')
      await migrator.query(
        `INSERT INTO public.password_credentials (user_id, password_hash, algorithm)
         VALUES ($1, $2, 'ARGON2ID'::public."PasswordCredentialAlgorithm")`,
        [user.id, '$argon2id$fixture-owner-hash'],
      )
      await migrator.query(
        'UPDATE public.password_credentials SET password_hash = $1 WHERE user_id = $2',
        ['$argon2id$fixture-rotated-hash', user.id],
      )
      await migrator.query('COMMIT')

      await expect(admin.passwordCredential.findUnique({ where: { userId: user.id } }))
        .resolves.toMatchObject({ userId: user.id, passwordHash: '$argon2id$fixture-rotated-hash' })
      for (const [client, directWriteUser] of [
        [appClient, directWriteUsers[0]!],
        [worker, directWriteUsers[1]!],
      ] as const) {
        await expect(client.query('SELECT user_id FROM public.password_credentials WHERE user_id = $1', [user.id]))
          .rejects.toThrow()
        await expect(client.query(
          `INSERT INTO public.password_credentials (user_id, password_hash, algorithm)
           VALUES ($1, $2, 'ARGON2ID'::public."PasswordCredentialAlgorithm")`,
          [directWriteUser.id, '$argon2id$fixture-direct-write'],
        )).rejects.toThrow()
        await expect(client.query(
          'UPDATE public.password_credentials SET password_hash = $1 WHERE user_id = $2',
          ['$argon2id$fixture-direct-update', user.id],
        )).rejects.toThrow()
        await expect(client.query(
          'DELETE FROM public.password_credentials WHERE user_id = $1',
          [user.id],
        )).rejects.toThrow()
      }
      await expect(admin.passwordCredential.findUnique({ where: { userId: user.id } }))
        .resolves.toMatchObject({ userId: user.id, passwordHash: '$argon2id$fixture-rotated-hash' })
    } finally {
      await migrator.query('ROLLBACK').catch(() => undefined)
      await Promise.all([migrator.end(), appClient.end(), worker.end()])
    }
  })

  it.each([
    ['argon2i', argon2.argon2i],
    ['argon2d', argon2.argon2d],
  ] as const)('rejects %s credentials at the database marker check', async (_algorithm, type) => {
    const identity = await createIdentity({ formalCredential: false })
    const hash = await argon2.hash(password, { type })
    await expect(admin.passwordCredential.create({
      data: { userId: identity.user.id, passwordHash: hash },
    })).rejects.toThrow()
  })

  it('registers PasswordLoginService in the app auth module', async () => {
    const module = await Test.createTestingModule({ imports: [AppModule.register(config('production'))] }).compile()
    expect(module.get(PasswordLoginService)).toBeInstanceOf(PasswordLoginService)
    await module.close()
  })
})
