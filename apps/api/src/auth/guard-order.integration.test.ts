import { randomUUID } from 'node:crypto'
import { Controller, Get, type INestApplication, RequestMethod, Req, UseGuards } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { NodeConfig } from '@aivoya/config'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { requestContextStore } from '@aivoya/observability'
import cookieParser from 'cookie-parser'
import type { Request } from 'express'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../app.module.js'
import { AuthModule } from './auth.module.js'
import { AuthenticatedRequestContextGuard } from './authenticated-request-context.guard.js'
import { PermissionGuard } from './permission.guard.js'
import { requirePermission } from './require-permission.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import type { SessionPrincipal } from './session-principal.js'
import { SessionRepository } from './session.repository.js'
import { SessionService } from './session.service.js'
import { TenantGuard } from './tenant.guard.js'

@Controller('guard-check')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
class GuardCheckController {
  @Get()
  @requirePermission('audit.read')
  check(@Req() current: Request) {
    return { auth: current.auth, context: requestContextStore.require() }
  }
}

function config(): NodeConfig {
  return {
    appEnv: 'test', nodeEnv: 'test', serviceName: 'api', port: 3355, appVersion: 'test',
    databaseUrl: 'postgresql://test:test@127.0.0.1:5432/test', redisUrl: 'redis://127.0.0.1:6379',
    webOrigin: 'http://127.0.0.1:3344', devLoginEnabled: false, trustProxy: false, logLevel: 'error',
    readinessRedisRequired: false, s3HealthUrl: undefined, mailpitHealthUrl: undefined,
    sentry: { dsn: undefined, environment: 'test', release: 'test', tracesSampleRate: 0 },
  }
}

describe('tenant and permission guard order', () => {
  let admin: ReturnType<typeof createDatabaseClient>
  let app: INestApplication
  let sessions: SessionService
  let cookie: string
  let identity: { userId: string; tenantId: string; membershipId: string }
  let principal: SessionPrincipal

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const user = await admin.user.create({ data: { emailNormalized: `guard-${randomUUID()}@aivoya.local`, displayName: 'Guard User' } })
    const tenant = await admin.tenant.create({ data: { slug: `guard-${randomUUID()}`, name: 'Guard Tenant', createdById: user.id } })
    const membership = await admin.membership.create({ data: { userId: user.id, tenantId: tenant.id } })
    identity = { userId: user.id, tenantId: tenant.id, membershipId: membership.id }
    const role = await admin.role.create({ data: { tenantId: tenant.id, key: 'tenant_admin', name: 'Tenant Admin' } })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })

    const module = await Test.createTestingModule({
      imports: [AppModule.register(config()), AuthModule], controllers: [GuardCheckController],
    })
      .overrideProvider(SessionService)
      .useFactory({ factory: (repository: SessionRepository) => new SessionService(repository), inject: [SessionRepository] })
      .compile()
    app = module.createNestApplication()
    app.use(cookieParser())
    app.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET }, { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await app.init()
    sessions = module.get(SessionService)
    const issued = await sessions.issue({ ...identity, remember: false })
    cookie = `aivoya_session=${issued.token}`
    principal = (await sessions.authenticate(issued.token))!
  })

  afterAll(async () => { await app?.close(); await admin?.$disconnect() })

  it('returns AUTH_REQUIRED before any tenant or permission guard', async () => {
    await request(app.getHttpServer()).get('/api/v1/guard-check').expect(401).expect({ code: 'AUTH_REQUIRED' })
  })

  it('does not grant audit.read merely because a role is named tenant_admin', async () => {
    expect(principal.roles).toContain('tenant_admin')
    expect(principal.permissions).not.toContain('audit.read')
    await request(app.getHttpServer()).get('/api/v1/guard-check').set('Cookie', cookie)
      .expect(403).expect({ code: 'PERMISSION_DENIED' })
  })

  it('uses permission keys and ignores spoofed tenant and permission inputs', async () => {
    const role = await admin.role.findFirstOrThrow({ where: { tenantId: identity.tenantId, key: 'tenant_admin' } })
    await admin.permission.upsert({ where: { key: 'audit.read' }, update: {}, create: { key: 'audit.read', description: 'audit read' } })
    await admin.rolePermission.create({ data: { tenantId: identity.tenantId, roleId: role.id, permissionKey: 'audit.read' } })
    const response = await request(app.getHttpServer()).get('/api/v1/guard-check')
      .set('Cookie', cookie).set('X-Tenant-ID', randomUUID()).send({ tenantId: randomUUID(), permissions: [] }).expect(200)
    expect(response.body.auth).toMatchObject({ actorId: identity.userId, tenantId: identity.tenantId, membershipId: identity.membershipId, permissions: ['audit.read'] })
    expect(response.body.context).toMatchObject({ actorId: identity.userId, tenantId: identity.tenantId, membershipId: identity.membershipId, permissions: ['audit.read'] })
  })

  it('denies a stale authenticated principal whose membership was deleted before permission checks', async () => {
    await admin.membership.delete({ where: { id: identity.membershipId } })
    vi.spyOn(sessions, 'authenticate').mockResolvedValue(principal)
    await request(app.getHttpServer()).get('/api/v1/guard-check').set('Cookie', cookie)
      .expect(403).expect({ code: 'TENANT_ACCESS_DENIED' })
  })
})
