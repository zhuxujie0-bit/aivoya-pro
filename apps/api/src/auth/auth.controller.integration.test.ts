import { randomUUID } from 'node:crypto'
import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { NodeConfig } from '@aivoya/config'
import { MeResponseSchema } from '@aivoya/contracts'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { requestContextStore } from '@aivoya/observability'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../app.module.js'
import { MeService } from './me.service.js'
import { SessionRepository } from './session.repository.js'
import { SessionService } from './session.service.js'

function config(): NodeConfig {
  return {
    appEnv: 'test', nodeEnv: 'test', serviceName: 'api', port: 3355,
    appVersion: 'test', databaseUrl: 'postgresql://test:test@127.0.0.1:5432/test',
    redisUrl: 'redis://127.0.0.1:6379', webOrigin: 'http://127.0.0.1:3344',
    devLoginEnabled: false, trustProxy: false, logLevel: 'error', readinessRedisRequired: false,
    s3HealthUrl: undefined, mailpitHealthUrl: undefined,
    sentry: { dsn: undefined, environment: 'test', release: 'test', tracesSampleRate: 0 },
  }
}

describe('authenticated session endpoints', () => {
  let admin: ReturnType<typeof createDatabaseClient>
  let app: INestApplication
  let sessions: SessionService
  let cookie: string
  let identity: { userId: string; tenantId: string; membershipId: string }
  let context: ReturnType<typeof requestContextStore.require> | undefined
  let subscriptionId: string

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const user = await admin.user.create({
      data: { emailNormalized: `session-${randomUUID()}@aivoya.local`, displayName: 'Session User' },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `session-${randomUUID()}`, name: 'Session Tenant', createdById: user.id },
    })
    const membership = await admin.membership.create({ data: { userId: user.id, tenantId: tenant.id } })
    identity = { userId: user.id, tenantId: tenant.id, membershipId: membership.id }
    const role = await admin.role.create({
      data: { tenantId: tenant.id, key: 'session_reader', name: 'Session Reader' },
    })
    await admin.permission.upsert({
      where: { key: 'audit.read' },
      update: {},
      create: { key: 'audit.read', description: 'Read audit records' },
    })
    await admin.rolePermission.create({
      data: { tenantId: tenant.id, roleId: role.id, permissionKey: 'audit.read' },
    })
    await admin.membershipRole.create({
      data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id },
    })

    const module = await Test.createTestingModule({ imports: [AppModule.register(config())] })
      .overrideProvider(SessionService)
      .useFactory({
        factory: (repository: SessionRepository) => new SessionService(repository),
        inject: [SessionRepository],
      })
      .compile()
    app = module.createNestApplication()
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
    sessions = module.get(SessionService)
    const issued = await sessions.issue({ ...identity, remember: false })
    cookie = `aivoya_session=${issued.token}`
    const me = module.get(MeService)
    const original = me.getCurrentUser.bind(me)
    vi.spyOn(me, 'getCurrentUser').mockImplementation(async (principal) => {
      context = requestContextStore.require()
      return original(principal)
    })
  })

  afterAll(async () => { await app?.close(); await admin?.$disconnect() })

  it('rejects missing and random cookies with AUTH_REQUIRED', async () => {
    for (const cookieHeader of [undefined, 'aivoya_session=random']) {
      const response = await request(app.getHttpServer()).get('/api/v1/me')
        .set(cookieHeader ? { Cookie: cookieHeader } : {})
        .expect(401)
      expect(response.body).toEqual({ code: 'AUTH_REQUIRED' })
    }
  })

  it('returns an empty entitlement summary without a current subscription', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(200)
    expect(MeResponseSchema.parse(response.body)).toEqual(response.body)
    expect(response.body).toMatchObject({
      user: { id: identity.userId }, tenant: { id: identity.tenantId }, membership: { id: identity.membershipId },
      permissions: ['audit.read'], entitlements: [],
    })
    expect(JSON.stringify(response.body)).not.toMatch(/token|hash|credential|ipHash|userAgentHash/i)
    expect(context).toMatchObject({
      actorId: identity.userId, tenantId: identity.tenantId, membershipId: identity.membershipId,
      permissions: ['audit.read'],
    })
    expect(context?.sessionId).toEqual(expect.any(String))
  })

  it('returns feature and quota entitlements without internal identifiers', async () => {
    const suffix = randomUUID()
    const featureKey = `phase0.test.feature.${suffix}`
    const quotaKey = `phase0.test.quota.${suffix}`
    await admin.entitlementDefinition.createMany({ data: [
      { key: featureKey, kind: 'FEATURE', description: 'Test feature' },
      { key: quotaKey, kind: 'QUOTA', description: 'Test quota', unit: 'jobs' },
    ] })
    const plan = await admin.plan.create({ data: { key: `plan-${suffix}`, version: 1, name: 'Entitlement plan' } })
    await admin.planEntitlement.createMany({ data: [
      { planId: plan.id, planVersion: plan.version, entitlementKey: featureKey, enabled: true },
      { planId: plan.id, planVersion: plan.version, entitlementKey: quotaKey, enabled: true, limitValue: 10n },
    ] })
    const subscription = await admin.tenantSubscription.create({
      data: { tenantId: identity.tenantId, planId: plan.id, planVersion: plan.version, startsAt: new Date(Date.now() - 60_000) },
    })
    subscriptionId = subscription.id
    await admin.quotaBucket.create({
      data: { tenantId: identity.tenantId, subscriptionId, entitlementKey: quotaKey, periodKey: '2026-07', limitValue: 10n, usedValue: 2n, reservedValue: 3n },
    })

    const response = await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(200)
    expect(response.body.entitlements).toEqual(expect.arrayContaining([
      { key: featureKey, kind: 'FEATURE', enabled: true, limit: null, used: null, reserved: null },
      { key: quotaKey, kind: 'QUOTA', enabled: true, limit: '10', used: '2', reserved: '3' },
    ]))
    expect(JSON.stringify(response.body.entitlements)).not.toMatch(/bucketId|subscriptionId|planId|tenantId/i)
  })

  it('returns no entitlements after the active subscription expires', async () => {
    await admin.tenantSubscription.update({
      data: { status: 'EXPIRED', endsAt: new Date(Date.now() - 1_000) },
      where: { id: subscriptionId },
    })
    const response = await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(200)
    expect(response.body.entitlements).toEqual([])
  })

  it('logs out idempotently, clears both cookie names, and revokes the session', async () => {
    const first = await request(app.getHttpServer()).post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    expect(first.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringMatching(/^aivoya_session=;/), expect.stringMatching(/^__Host-aivoya_session=;/),
    ]))
    await request(app.getHttpServer()).post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(401).expect({ code: 'AUTH_REQUIRED' })
  })
})
