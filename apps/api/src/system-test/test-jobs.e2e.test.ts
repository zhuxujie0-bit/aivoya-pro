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
import { TEST_JOB_COMMAND_HOOK, type TestJobCommandHook } from './test-jobs.service.js'

type Identity = Readonly<{
  userId: string
  tenantId: string
  membershipId: string
  cookie: string
}>

function config(appEnv: 'development' | 'test' | 'production'): NodeConfig {
  return loadNodeConfig({
    NODE_ENV: 'test',
    APP_ENV: appEnv,
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false',
    LOG_LEVEL: 'error',
  }, 'api')
}

describe('development test jobs', () => {
  let admin: DatabaseClient
  let app: INestApplication
  let faultApp: INestApplication
  let testApp: INestApplication
  let productionApp: INestApplication

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    app = await createApi(config('development'))
    faultApp = await createApi(config('development'), {
      afterQuotaReserve: async () => { throw new Error('FAULT_AFTER_QUOTA_RESERVE') },
    })
    testApp = await createApi(config('test'))
    productionApp = await createApi(config('production'))
  })

  afterAll(async () => {
    await Promise.all([app?.close(), faultApp?.close(), testApp?.close(), productionApp?.close()])
    await admin?.$disconnect()
  })

  it('creates and reads one real job and replays without reserving quota twice', async () => {
    const identity = await seedIdentity(app, ['job.create', 'job.read'], 10n)
    const first = await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'echo-command')
      .send({ text: 'hello' })
      .expect(202)
    expect(first.body).toMatchObject({ jobId: expect.any(String), status: 'ACCEPTED' })
    expect(first.headers.location).toBe(`/api/v1/dev/test-jobs/${first.body.jobId}`)

    const replay = await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'echo-command')
      .send({ text: 'hello' })
      .expect(202)
      .expect('Idempotency-Replayed', 'true')
    expect(replay.body).toEqual(first.body)

    await request(app.getHttpServer())
      .get(`/api/v1/dev/test-jobs/${first.body.jobId}`)
      .set('Cookie', identity.cookie)
      .expect('Cache-Control', 'no-store')
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ id: first.body.jobId, status: 'ACCEPTED' }))

    const [bucket, ledger, jobs, outbox, events, audit, commands] = await Promise.all([
      admin.quotaBucket.findFirstOrThrow({ where: { tenantId: identity.tenantId } }),
      admin.usageLedger.findMany({ where: { tenantId: identity.tenantId } }),
      admin.backgroundJob.count({ where: { tenantId: identity.tenantId } }),
      admin.outboxEvent.count({ where: { tenantId: identity.tenantId } }),
      admin.systemEvent.count({ where: { tenantId: identity.tenantId } }),
      admin.auditEvent.count({ where: { tenantId: identity.tenantId, action: 'JOB_ACCEPTED' } }),
      admin.idempotencyRequest.count({ where: { tenantId: identity.tenantId } }),
    ])
    expect(bucket).toMatchObject({ usedValue: 0n, reservedValue: 1n })
    expect(ledger).toEqual([expect.objectContaining({
      action: 'RESERVE',
      operationKey: `job:${first.body.jobId}:g0:reserve`,
      amount: 1n,
    })])
    expect({ jobs, outbox, events, audit, commands }).toEqual({
      jobs: 1, outbox: 1, events: 1, audit: 1, commands: 1,
    })
  })

  it('rolls back reserve, job, Outbox, event, audit, and idempotency after a post-reserve fault', async () => {
    const identity = await seedIdentity(faultApp, ['job.create', 'job.read'], 10n)
    await request(faultApp.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'reserve-rollback')
      .send({ text: 'rollback everything' })
      .expect(500)

    await expect(commandState(identity.tenantId)).resolves.toEqual({
      reserved: 0n,
      ledger: 0,
      jobs: 0,
      outbox: 0,
      events: 0,
      audit: 0,
      idempotency: 0,
    })
  })

  it('returns QUOTA_EXCEEDED with zero command side effects', async () => {
    const identity = await seedIdentity(app, ['job.create', 'job.read'], 0n)
    await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'quota-exceeded')
      .send({ text: 'must not exist' })
      .expect(409)
      .expect({ code: 'QUOTA_EXCEEDED' })
    await expect(commandState(identity.tenantId)).resolves.toEqual({
      reserved: 0n,
      ledger: 0,
      jobs: 0,
      outbox: 0,
      events: 0,
      audit: 0,
      idempotency: 0,
    })
  })

  it('maps missing and reused idempotency keys to their public HTTP errors', async () => {
    const identity = await seedIdentity(app, ['job.create', 'job.read'], 10n)
    await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .send({ text: 'missing key' })
      .expect(400)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' }))

    await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'reused-command')
      .send({ text: 'original' })
      .expect(202)
    await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', identity.cookie)
      .set('Idempotency-Key', 'reused-command')
      .send({ text: 'changed' })
      .expect(409)
      .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' }))
  })

  it('enforces create/read permissions and tenant isolation', async () => {
    const owner = await seedIdentity(app, ['job.create', 'job.read'], 10n)
    const reader = await seedIdentity(app, ['job.read'], 10n)
    const denied = await seedIdentity(app, [], 10n)
    const created = await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', owner.cookie)
      .set('Idempotency-Key', 'private-job')
      .send({ text: 'private' })
      .expect(202)

    await request(app.getHttpServer())
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', reader.cookie)
      .set('Idempotency-Key', 'not-allowed')
      .send({ text: 'forbidden' })
      .expect(403)
      .expect({ code: 'PERMISSION_DENIED' })
    await request(app.getHttpServer())
      .get(`/api/v1/dev/test-jobs/${created.body.jobId}`)
      .set('Cookie', denied.cookie)
      .expect(403)
      .expect({ code: 'PERMISSION_DENIED' })
    await request(app.getHttpServer())
      .get(`/api/v1/dev/test-jobs/${created.body.jobId}`)
      .set('Cookie', reader.cookie)
      .expect(404)
  })

  it.each([
    ['test', () => testApp],
    ['production', () => productionApp],
  ] as const)('does not register either development route in %s', async (_environment, getApp) => {
    await request(getApp().getHttpServer()).post('/api/v1/dev/test-jobs').send({ text: 'x' }).expect(404)
    await request(getApp().getHttpServer()).get(`/api/v1/dev/test-jobs/${randomUUID()}`).expect(404)
  })

  async function createApi(nodeConfig: NodeConfig, hook?: TestJobCommandHook): Promise<INestApplication> {
    const builder = Test.createTestingModule({ imports: [AppModule.register(nodeConfig)] })
    if (hook) builder.overrideProvider(TEST_JOB_COMMAND_HOOK).useValue(hook)
    const module = await builder.compile()
    const nestApp = module.createNestApplication()
    nestApp.use(cookieParser())
    nestApp.setGlobalPrefix('api/v1', { exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ] })
    await nestApp.init()
    return nestApp
  }

  async function seedIdentity(
    nestApp: INestApplication,
    permissions: Array<'job.create' | 'job.read'>,
    limit: bigint,
  ): Promise<Identity> {
    const suffix = randomUUID()
    const user = await admin.user.create({
      data: { emailNormalized: `jobs-${suffix}@aivoya.local`, displayName: 'Jobs User' },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `jobs-${suffix}`, name: 'Jobs Tenant', createdById: user.id },
    })
    const membership = await admin.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
    const role = await admin.role.create({
      data: { tenantId: tenant.id, key: `jobs-${suffix}`, name: 'Jobs Role' },
    })
    await admin.permission.createMany({
      data: [
        { key: 'job.create', description: 'Create jobs' },
        { key: 'job.read', description: 'Read jobs' },
      ],
      skipDuplicates: true,
    })
    if (permissions.length > 0) {
      await admin.rolePermission.createMany({
        data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })),
      })
    }
    await admin.membershipRole.create({
      data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id },
    })

    await admin.entitlementDefinition.upsert({
      where: { key: TEST_JOB_ENTITLEMENT_KEY },
      update: {},
      create: {
        key: TEST_JOB_ENTITLEMENT_KEY,
        kind: 'QUOTA',
        description: 'Development test jobs',
        unit: 'job',
      },
    })
    const plan = await admin.plan.create({
      data: { key: `jobs-${suffix}`, version: 1, name: 'Jobs Test Plan' },
    })
    await admin.planEntitlement.create({
      data: {
        planId: plan.id,
        planVersion: plan.version,
        entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
        limitValue: limit,
      },
    })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
    const subscription = await admin.tenantSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: plan.id,
        planVersion: plan.version,
        startsAt: new Date(0),
      },
    })
    await admin.quotaBucket.create({
      data: {
        tenantId: tenant.id,
        subscriptionId: subscription.id,
        entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
        periodKey: TEST_JOB_PERIOD_KEY,
        limitValue: limit,
      },
    })

    const issued = await nestApp.get(SessionService).issue({
      userId: user.id,
      tenantId: tenant.id,
      membershipId: membership.id,
      remember: false,
    })
    return {
      userId: user.id,
      tenantId: tenant.id,
      membershipId: membership.id,
      cookie: `aivoya_session=${issued.token}`,
    }
  }

  async function commandState(tenantId: string) {
    const [bucket, ledger, jobs, outbox, events, audit, idempotency] = await Promise.all([
      admin.quotaBucket.findFirstOrThrow({ where: { tenantId } }),
      admin.usageLedger.count({ where: { tenantId } }),
      admin.backgroundJob.count({ where: { tenantId } }),
      admin.outboxEvent.count({ where: { tenantId } }),
      admin.systemEvent.count({ where: { tenantId } }),
      admin.auditEvent.count({ where: { tenantId } }),
      admin.idempotencyRequest.count({ where: { tenantId } }),
    ])
    return { reserved: bucket.reservedValue, ledger, jobs, outbox, events, audit, idempotency }
  }
})
