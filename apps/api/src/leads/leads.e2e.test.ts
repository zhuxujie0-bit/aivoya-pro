import { randomUUID } from 'node:crypto'
import { type INestApplication, RequestMethod } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import type { LeadCandidatePayload } from '@aivoya/contracts'
import { createDatabaseClient, type DatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../app.module.js'
import { SessionService } from '../auth/session.service.js'

describe('leads API', () => {
  let app: INestApplication
  let admin: DatabaseClient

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

  it('previews without writing and commits one tenant-scoped result once', async () => {
    const owner = await seedIdentity(admin, app, ['lead.read', 'lead.manage'])
    const reader = await seedIdentity(admin, app, ['lead.read'])
    const other = await seedIdentity(admin, app, ['lead.read', 'lead.manage'])
    const candidate = candidateFixture()
    const clientBatchId = randomUUID()
    const preview = await request(app.getHttpServer()).post('/api/v1/leads/imports/preview')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `preview-${randomUUID()}`)
      .send({ clientBatchId, candidates: [candidate] }).expect(201)
    expect(preview.body.items[0]).toMatchObject({ disposition: 'create', matchLeadId: null })

    await request(app.getHttpServer()).get('/api/v1/leads')
      .set('Cookie', owner.cookie).expect(200).expect({ items: [], nextCursor: null })
    await request(app.getHttpServer()).post('/api/v1/leads/imports/preview')
      .set('Cookie', reader.cookie).set('Idempotency-Key', `denied-${randomUUID()}`)
      .send({ clientBatchId: randomUUID(), candidates: [candidateFixture()] }).expect(403)
    await request(app.getHttpServer()).post('/api/v1/leads/imports/preview')
      .set('Cookie', owner.cookie).send({ clientBatchId: randomUUID(), candidates: [candidateFixture()] })
      .expect(400).expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' }))
    await request(app.getHttpServer()).post('/api/v1/leads/imports/preview')
      .set('Cookie', owner.cookie).set('Idempotency-Key', `mismatch-${randomUUID()}`)
      .send({ clientBatchId, candidates: [candidateFixture()] })
      .expect(409).expect(({ body }) => expect(body).toMatchObject({ code: 'IMPORT_BATCH_PAYLOAD_MISMATCH' }))

    const idempotencyKey = `commit-${randomUUID()}`
    const first = await request(app.getHttpServer())
      .post(`/api/v1/leads/imports/${preview.body.batchId}/commit`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', idempotencyKey)
      .send({ resolutions: [] }).expect(201)
    const second = await request(app.getHttpServer())
      .post(`/api/v1/leads/imports/${preview.body.batchId}/commit`)
      .set('Cookie', owner.cookie).set('Idempotency-Key', idempotencyKey)
      .send({ resolutions: [] }).expect('Idempotency-Replayed', 'true').expect(201)
    expect(second.body).toEqual(first.body)

    const leadId = first.body.items[0].leadId
    await request(app.getHttpServer()).get('/api/v1/leads')
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body.items).toEqual([
        expect.objectContaining({ id: leadId, displayName: candidate.displayName }),
      ]))
    await request(app.getHttpServer()).get(`/api/v1/leads/${leadId}`)
      .set('Cookie', owner.cookie).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({
        id: leadId,
        contacts: [expect.objectContaining({ normalizedValue: 'sales@example.de' })],
        evidence: [expect.objectContaining({ field: 'email' })],
      }))
    await request(app.getHttpServer()).get(`/api/v1/leads/${leadId}`)
      .set('Cookie', other.cookie).expect(404)
  })
})

function candidateFixture(): LeadCandidatePayload {
  const candidateId = randomUUID()
  return {
    candidateId,
    displayName: 'Example Stamping GmbH',
    companyRoles: ['manufacturer'],
    primaryDomain: `example-${candidateId}.de`,
    websiteUrl: `https://example-${candidateId}.de/`,
    country: 'Germany', city: 'Stuttgart', address: 'Example Straße 1, Stuttgart',
    contacts: [{ kind: 'email', value: 'sales@example.de', normalizedValue: 'sales@example.de' }],
    externalIdentities: [{ provider: 'google_maps', externalId: `place-${candidateId}` }],
    sources: [{
      sourceId: randomUUID(), provider: 'official_website',
      sourceUrl: `https://example-${candidateId}.de/contact`, pageTitle: 'Contact',
      collectedAt: '2026-08-12T08:00:00.000Z',
    }],
    evidence: [{
      field: 'email', value: 'sales@example.de',
      sourceUrl: `https://example-${candidateId}.de/contact`, pageTitle: 'Contact',
      collectedAt: '2026-08-12T08:00:00.000Z', method: 'mailto', excerpt: 'sales@example.de',
    }],
    confidence: 0.92,
  }
}

async function seedIdentity(
  database: DatabaseClient,
  application: INestApplication,
  permissions: Array<'lead.read' | 'lead.manage'>,
) {
  const suffix = randomUUID()
  const user = await database.user.create({
    data: { emailNormalized: `lead-${suffix}@aivoya.local`, displayName: 'Lead User' },
  })
  const tenant = await database.tenant.create({
    data: { slug: `lead-${suffix}`, name: 'Lead Tenant', createdById: user.id },
  })
  const membership = await database.membership.create({ data: { tenantId: tenant.id, userId: user.id } })
  const role = await database.role.create({ data: { tenantId: tenant.id, key: `lead-${suffix}`, name: 'Lead Role' } })
  for (const key of ['lead.read', 'lead.manage'] as const) await database.permission.upsert({
    where: { key }, update: {}, create: { key, description: key },
  })
  await database.rolePermission.createMany({
    data: permissions.map((permissionKey) => ({ tenantId: tenant.id, roleId: role.id, permissionKey })),
  })
  await database.membershipRole.create({
    data: { tenantId: tenant.id, membershipId: membership.id, roleId: role.id },
  })
  const issued = await application.get(SessionService).issue({
    userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false,
  })
  return { cookie: `aivoya_session=${issued.token}` }
}

function config() {
  return loadNodeConfig({
    NODE_ENV: 'test', APP_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379', WEB_ORIGIN: 'http://127.0.0.1:3344', LOG_LEVEL: 'error',
  }, 'api')
}
