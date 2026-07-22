import { randomUUID } from 'node:crypto'
import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  createDatabaseClient,
  type DatabaseClient,
  TEST_JOB_ENTITLEMENT_KEY,
  TEST_JOB_PERIOD_KEY,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'

type Identity = Readonly<{ userId: string; tenantId: string; membershipId: string; cookie: string }>

function config(): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'development',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false', LOG_LEVEL: 'error',
  }, 'api')
}

describe('manual job recovery', () => {
  let admin: DatabaseClient
  let app: INestApplication

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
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

  it('increments generation once, retains DLQ, writes a hashed audit reason, and replays duplicate commands', async () => {
    const identity = await seedIdentity(10n)
    const job = await seedDeadEchoJob(identity)
    const call = () => request(app.getHttpServer())
      .post(`/api/v1/system/jobs/${job.id}/retry`)
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'recover-once')
      .send({ reason: 'operator verified provider recovery' })
      .expect(202)

    const first = await call()
    const replay = await call().expect('Idempotency-Replayed', 'true')
    expect(first.body).toEqual({ jobId: job.id, generation: 1, status: 'ACCEPTED' })
    expect(replay.body).toEqual(first.body)
    await expect(admin.deadLetterEntry.count({ where: { tenantId: identity.tenantId, backgroundJobId: job.id } })).resolves.toBe(1)
    await expect(admin.outboxEvent.count({ where: { tenantId: identity.tenantId, backgroundJobId: job.id, dedupeKey: `job:${job.id}:1`, status: 'PENDING' } })).resolves.toBe(1)
    await expect(admin.usageLedger.findMany({ where: { tenantId: identity.tenantId, operationKey: `job:${job.id}:g1:reserve` }, select: { action: true, operationKey: true, amount: true } })).resolves.toEqual([
      { action: 'RESERVE', operationKey: `job:${job.id}:g1:reserve`, amount: 1n },
    ])
    const audit = await admin.auditEvent.findFirstOrThrow({ where: { tenantId: identity.tenantId, action: 'background_job.manual_retry', resourceId: job.id } })
    expect(audit.after).toMatchObject({ generation: 1, reasonHash: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(JSON.stringify(audit)).not.toContain('operator verified provider recovery')
  })

  async function seedIdentity(limit: bigint): Promise<Identity> {
    const suffix = randomUUID()
    const user = await admin.user.create({ data: { emailNormalized: `recovery-${suffix}@aivoya.local`, displayName: 'Recovery User' } })
    const tenant = await admin.tenant.create({ data: { slug: `recovery-${suffix}`, name: 'Recovery Tenant', createdById: user.id } })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
    const role = await admin.role.create({ data: { tenantId: tenant.id, key: `recovery-${suffix}`, name: 'Recovery Role' } })
    await admin.permission.upsert({ where: { key: 'job.recover' }, update: {}, create: { key: 'job.recover', description: 'Recover jobs' } })
    await admin.rolePermission.create({ data: { tenantId: tenant.id, roleId: role.id, permissionKey: 'job.recover' } })
    await admin.membershipRole.create({ data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id } })
    await admin.entitlementDefinition.upsert({ where: { key: TEST_JOB_ENTITLEMENT_KEY }, update: {}, create: { key: TEST_JOB_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Test jobs', unit: 'job' } })
    const plan = await admin.plan.create({ data: { key: `recovery-${suffix}`, version: 1, name: 'Recovery Plan' } })
    await admin.planEntitlement.create({ data: { planId: plan.id, planVersion: 1, entitlementKey: TEST_JOB_ENTITLEMENT_KEY, limitValue: limit } })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
    const subscription = await admin.tenantSubscription.create({ data: { tenantId: tenant.id, planId: plan.id, planVersion: 1, startsAt: new Date(0) } })
    await admin.quotaBucket.create({ data: { tenantId: tenant.id, subscriptionId: subscription.id, entitlementKey: TEST_JOB_ENTITLEMENT_KEY, periodKey: TEST_JOB_PERIOD_KEY, limitValue: limit } })
    const issued = await app.get(SessionService).issue({ userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false })
    return { userId: user.id, tenantId: tenant.id, membershipId: membership.id, cookie: `aivoya_session=${issued.token}` }
  }

  async function seedDeadEchoJob(identity: Identity): Promise<{ id: string }> {
    const job = await admin.backgroundJob.create({ data: {
      tenantId: identity.tenantId, type: 'system.test.echo.v1', businessKey: `dead:${randomUUID()}`,
      status: 'DEAD', requestedById: identity.userId, requestId: randomUUID(), input: { text: 'retry me' },
      errorCode: 'TEST_FAILURE', finishedAt: new Date(),
    } })
    await admin.deadLetterEntry.create({ data: {
      tenantId: identity.tenantId, backgroundJobId: job.id, generation: 0,
      reasonCode: 'TEST_FAILURE', safeError: { code: 'TEST_FAILURE' },
    } })
    return { id: job.id }
  }
})
