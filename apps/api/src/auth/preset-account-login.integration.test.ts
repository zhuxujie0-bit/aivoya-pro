import { randomUUID } from 'node:crypto'
import { RequestMethod, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  createDatabaseClient,
  decommissionPresetAccounts,
  provisionPresetAccounts,
  SYSTEM_ACTOR_ID,
} from '@aivoya/database'
import { getPostgres16Fixture, type Postgres16FixtureUrls } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../app.module.js'

function config(): NodeConfig {
  const loaded = loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'production', APP_VERSION: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false', LOG_LEVEL: 'error',
  }, 'api')
  return {
    ...loaded,
    authLoginAbuse: {
      ...loaded.authLoginAbuse,
      keyPrefix: `aivoya:test:preset-login:${randomUUID()}`,
      ipShortMaxAttempts: 10_000,
      ipLongMaxAttempts: 100_000,
    },
  }
}

describe('provisioned preset account formal login', () => {
  let urls: Postgres16FixtureUrls
  let admin: ReturnType<typeof createDatabaseClient>
  let app: INestApplication
  let tenantId: string
  let tenantSlug: string
  let accounts: Array<{
    kind: 'SHARED_ADMIN' | 'EXPERIENCE_PRESET'
    userId: string
    membershipId: string
    email: string
    displayName: string
    password: string
  }>

  beforeAll(async () => {
    urls = getPostgres16Fixture().urls
    admin = createDatabaseClient(urls.admin)
    const suffix = randomUUID()
    tenantSlug = `preset-login-${suffix}`
    tenantId = (await admin.tenant.create({ data: { slug: tenantSlug, name: 'Preset login tenant', createdById: SYSTEM_ACTOR_ID } })).id
    await admin.role.createMany({ data: [
      { tenantId, key: 'tenant_admin', name: 'Tenant admin', systemManaged: true },
      { tenantId, key: 'sales', name: 'Sales', systemManaged: true },
    ] })
    await admin.permission.upsert({ where: { key: 'lead.read' }, update: {}, create: { key: 'lead.read', description: 'Read leads' } })
    const roles = await admin.role.findMany({ where: { tenantId }, select: { id: true, key: true } })
    await admin.rolePermission.createMany({ data: roles.map((role) => ({ tenantId, roleId: role.id, permissionKey: 'lead.read' })) })
    accounts = [
      { kind: 'SHARED_ADMIN', userId: randomUUID(), membershipId: randomUUID(), email: `preset-login-admin-${suffix}@example.invalid`, displayName: 'Preset login admin', password: 'preset-login-admin-password-more-than-20' },
      ...Array.from({ length: 10 }, (_, index) => ({ kind: 'EXPERIENCE_PRESET' as const, userId: randomUUID(), membershipId: randomUUID(), email: `preset-login-experience-${index}-${suffix}@example.invalid`, displayName: `Preset login experience ${index}`, password: `preset-login-experience-password-${index}-more-than-20` })),
    ]
    await provisionPresetAccounts(urls.migrator, { tenantId, tenantSlug, actorUserId: SYSTEM_ACTOR_ID, requestId: randomUUID(), accounts })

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
    await app?.close()
    await admin?.$disconnect()
  })

  it('runs the complete login, RBAC, decommission and cookie lifecycle', async () => {
    let experienceCookie: string | undefined
    for (const account of [accounts[0]!, accounts[1]!]) {
      const login = await request(app.getHttpServer()).post('/api/v1/auth/login')
        .send({ email: account.email, password: account.password, tenantSlug })
        .expect(204)
      const cookie = login.headers['set-cookie']?.[0]
      expect(cookie).toMatch(/^aivoya_session=/)
      if (!cookie) throw new Error('login did not issue a session cookie')
      if (account.kind === 'EXPERIENCE_PRESET') experienceCookie = cookie
      const me = await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie).expect(200)
      expect(me.body).toMatchObject({ tenant: { id: tenantId, slug: tenantSlug }, user: { id: account.userId }, membership: { id: account.membershipId } })
      expect(me.body.membership.roles).toEqual([account.kind === 'SHARED_ADMIN' ? 'tenant_admin' : 'sales'])
      expect(me.body.permissions).toEqual(['lead.read'])
    }
    const users = await admin.user.findMany({ where: { id: { in: accounts.map((account) => account.userId) } }, select: { devCredentialHash: true } })
    expect(users.every((user) => user.devCredentialHash === null)).toBe(true)
    if (!experienceCookie) throw new Error('experience login did not issue a session cookie')
    await decommissionPresetAccounts(urls.migrator, { tenantId, tenantSlug, actorUserId: SYSTEM_ACTOR_ID, requestId: randomUUID() })
    await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', experienceCookie).expect(401).expect({ code: 'AUTH_REQUIRED' })
    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: accounts[1]!.email, password: accounts[1]!.password, tenantSlug })
      .expect(401)
      .expect({ code: 'AUTH_INVALID_CREDENTIALS' })
    const adminLogin = await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: accounts[0]!.email, password: accounts[0]!.password, tenantSlug })
      .expect(204)
    const adminCookie = adminLogin.headers['set-cookie']?.[0]
    if (!adminCookie) throw new Error('shared admin login did not issue a session cookie')
    const adminMe = await request(app.getHttpServer()).get('/api/v1/me').set('Cookie', adminCookie).expect(200)
    expect(adminMe.body).toMatchObject({ tenant: { id: tenantId, slug: tenantSlug }, user: { id: accounts[0]!.userId }, membership: { id: accounts[0]!.membershipId } })
    expect(adminMe.body.membership.roles).toEqual(['tenant_admin'])
    expect(adminMe.body.permissions).toEqual(['lead.read'])
  })
})
