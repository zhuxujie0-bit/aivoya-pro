import { randomUUID } from 'node:crypto'
import { Logger, type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { MeResponseSchema } from '@aivoya/contracts'
import { createDatabaseClient, SecurityEventService } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { requestContextStore } from '@aivoya/observability'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../app.module.js'
import { MeService } from './me.service.js'
import { SessionService } from './session.service.js'
import { digestSessionToken } from './session-token.js'

function config(): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false', LOG_LEVEL: 'error',
  }, 'api')
}

describe('authenticated session endpoints', () => {
  let admin: ReturnType<typeof createDatabaseClient>
  let app: INestApplication
  let failingSinkApp: INestApplication
  let sessions: SessionService
  let failingSinkSessions: SessionService
  const failingSink = { record: vi.fn().mockRejectedValue(new Error('sink unavailable')) }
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
    for (const permission of [
      { key: 'audit.read', description: 'Read audit records' },
      { key: 'content.read', description: 'Read content' },
      { key: 'content.manage', description: 'Manage content' },
    ] as const) {
      await admin.permission.upsert({ where: { key: permission.key }, update: {}, create: permission })
      await admin.rolePermission.create({
        data: { tenantId: tenant.id, roleId: role.id, permissionKey: permission.key },
      })
    }
    await admin.membershipRole.create({
      data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id },
    })

    const module = await Test.createTestingModule({ imports: [AppModule.register(config())] }).compile()
    app = module.createNestApplication()
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
    sessions = module.get(SessionService)
    const failingModule = await Test.createTestingModule({ imports: [AppModule.register(config())] })
      .overrideProvider(SecurityEventService)
      .useValue(failingSink)
      .compile()
    failingSinkApp = failingModule.createNestApplication()
    failingSinkApp.use(cookieParser())
    failingSinkApp.setGlobalPrefix('api/v1')
    await failingSinkApp.init()
    failingSinkSessions = failingModule.get(SessionService)
    const issued = await sessions.issue({ ...identity, remember: false })
    cookie = `aivoya_session=${issued.token}`
    const me = module.get(MeService)
    const original = me.getCurrentUser.bind(me)
    vi.spyOn(me, 'getCurrentUser').mockImplementation(async (principal) => {
      context = requestContextStore.require()
      return original(principal)
    })
  })

  afterAll(async () => {
    await Promise.all([app?.close(), failingSinkApp?.close()])
    await admin?.$disconnect()
  })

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
      permissions: expect.arrayContaining(['content.read', 'content.manage', 'audit.read']), subscription: null, entitlements: [],
    })
    expect(JSON.stringify(response.body)).not.toMatch(/token|hash|credential|ipHash|userAgentHash/i)
    expect(context).toMatchObject({
      actorId: identity.userId, tenantId: identity.tenantId, membershipId: identity.membershipId,
      permissions: expect.arrayContaining(['content.read', 'content.manage', 'audit.read']),
    })
    expect(context?.sessionId).toEqual(expect.any(String))
  })

  it('writes a brand profile and reads the same persisted values back', async () => {
    const input = {
      version: 0,
      companyName: '真实公司资料',
      nameEn: 'Persisted Company',
      site: 'persisted.example',
      business: 'Precision components',
      address: 'Ningbo address',
      signature: '{姓名} · {职位}',
    }
    const saved = await request(app.getHttpServer())
      .patch('/api/v1/brand-profile')
      .set('Cookie', cookie)
      .send(input)
      .expect(200)
    expect(saved.body).toMatchObject({ ...input, id: expect.any(String), version: 1 })

    await request(app.getHttpServer())
      .get('/api/v1/brand-profile')
      .set('Cookie', cookie)
      .expect(200, saved.body)
    await expect(admin.brandProfileVersion.findFirstOrThrow({
      where: { tenantId: identity.tenantId },
    })).resolves.toMatchObject({
      voice: input.signature,
      companyFacts: {
        nameEn: input.nameEn,
        site: input.site,
        business: input.business,
        address: input.address,
      },
    })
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
    await admin.tenant.update({
      where: { id: identity.tenantId },
      data: { accountManagerName: 'Account Manager', accountManagerEmail: 'manager@example.com' },
    })

    const response = await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(200)
    expect(response.body.entitlements).toEqual(expect.arrayContaining([
      { key: featureKey, kind: 'FEATURE', enabled: true, limit: null, used: null, reserved: null },
      { key: quotaKey, kind: 'QUOTA', enabled: true, limit: '10', used: '2', reserved: '3' },
    ]))
    expect(response.body.subscription).toEqual({ planKey: plan.key, planName: 'Entitlement plan', endsAt: null })
    expect(response.body.tenant).toMatchObject({
      accountManagerName: 'Account Manager', accountManagerEmail: 'manager@example.com',
    })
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
    const firstRequestId = randomUUID()
    const duplicateRequestId = randomUUID()
    const randomRequestId = randomUUID()
    const token = cookie.slice('aivoya_session='.length)
    const first = await request(app.getHttpServer()).post('/api/v1/auth/logout')
      .set('Cookie', cookie).set('X-Request-ID', firstRequestId).expect(204)
    expect(first.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringMatching(/^aivoya_session=;/), expect.stringMatching(/^__Host-aivoya_session=;/),
    ]))
    await request(app.getHttpServer()).post('/api/v1/auth/logout')
      .set('Cookie', cookie).set('X-Request-ID', duplicateRequestId).expect(204)
    await request(app.getHttpServer()).post('/api/v1/auth/logout')
      .set('Cookie', `aivoya_session=${randomUUID()}`).set('X-Request-ID', randomRequestId).expect(204)
    await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(401).expect({ code: 'AUTH_REQUIRED' })

    await expect(admin.securityEvent.findMany({
      where: { requestId: { in: [firstRequestId, duplicateRequestId, randomRequestId] } },
    })).resolves.toEqual([expect.objectContaining({
      type: 'SESSION_REVOKED',
      outcome: 'SUCCESS',
      actorUserId: identity.userId,
      tenantHint: identity.tenantId,
      requestId: firstRequestId,
      details: { reason: 'LOGOUT' },
    })])
    const stored = await admin.securityEvent.findFirstOrThrow({ where: { requestId: firstRequestId } })
    expect(JSON.stringify(stored)).not.toContain(token)
  })

  it('returns 204 and keeps the session revoked when the security sink fails', async () => {
    const loggerError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    failingSink.record.mockClear()
    const issued = await failingSinkSessions.issue({ ...identity, remember: false })
    const requestId = randomUUID()

    await request(failingSinkApp.getHttpServer()).post('/api/v1/auth/logout')
      .set('Cookie', `aivoya_session=${issued.token}`)
      .set('X-Request-ID', requestId)
      .expect(204)

    await expect(admin.session.findUniqueOrThrow({
      where: { tokenHash: digestSessionToken(issued.token) },
    })).resolves.toMatchObject({ revokedReason: 'LOGOUT', revokedAt: expect.any(Date) })
    expect(failingSink.record).toHaveBeenCalledOnce()
    expect(loggerError).toHaveBeenCalledWith('SECURITY_EVENT_RECORD_FAILED')
    loggerError.mockRestore()
  })
})
