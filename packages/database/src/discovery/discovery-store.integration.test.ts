import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createCanonicalCandidateCompany,
  createDiscoveryRunDefinition,
  createRawDiscoveryEvidence,
} from '@aivoya/buyer-qualification'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { DiscoveryStore } from './discovery-store.js'

describe('DiscoveryStore PostgreSQL persistence', () => {
  let admin: DatabaseClient
  let tenantId: string
  let actorId: string
  const store = new DiscoveryStore()

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    const actor = await admin.user.create({ data: {
      emailNormalized: `discovery-store-${randomUUID()}@aivoya.local`, displayName: 'Discovery store author',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `discovery-store-${randomUUID()}`, name: 'Discovery store', createdById: actorId,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('persists an immutable evidence/run/candidate graph and replays identical canonical input', async () => {
    const fixture = discoveryFixture(tenantId)
    const first = await withTenantTransaction(context(), (tx) => store.persist(tx, context(), fixture))
    const replay = await withTenantTransaction(context(), (tx) => store.persist(tx, context(), fixture))
    const [run, candidates] = await withTenantTransaction(context(), async (tx) => [
      await store.getRun(tx, fixture.run.id),
      await store.listCandidates(tx, fixture.run.id),
    ])

    expect(first).toEqual({ replayed: false, runId: fixture.run.id, candidateIds: [fixture.candidates[0]!.id] })
    expect(replay).toEqual({ replayed: true, runId: fixture.run.id, candidateIds: [fixture.candidates[0]!.id] })
    expect(run).toEqual(fixture.run)
    expect(candidates).toEqual(fixture.candidates)
    await expect(admin.buyerDiscoveryRawEvidence.count({ where: { tenantId } })).resolves.toBe(2)
    await expect(admin.buyerDiscoveryCandidateFact.findMany({ where: { tenantId }, orderBy: { key: 'asc' } }))
      .resolves.toEqual(expect.arrayContaining([
        expect.objectContaining({ key: 'company.isManufacturer', state: 'OBSERVED', hasValue: true, value: false }),
        expect.objectContaining({ key: 'company.annualSpend', state: 'UNKNOWN', hasValue: false, value: null }),
      ]))
  })

  it('reads the exact tenant-scoped candidate evidence snapshot and replays it identically', async () => {
    const fixture = discoveryFixture(tenantId, '-snapshot')
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), fixture))

    const first = await withTenantTransaction(context(), (tx) => store.getCandidateSnapshot(tx, fixture.candidates[0]!.id))
    const second = await withTenantTransaction(context(), (tx) => store.getCandidateSnapshot(tx, fixture.candidates[0]!.id))
    const expectedEvidence = [...fixture.evidence].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)

    expect(first).toEqual({ candidate: fixture.candidates[0], evidence: expectedEvidence })
    expect(second).toEqual(first)
  })

  it('returns only the candidate evidence closure, excluding unrelated raw evidence', async () => {
    const fixture = discoveryFixture(tenantId, '-closure')
    const unrelated = createRawDiscoveryEvidence({
      tenantId, providerId: 'unrelated-provider', providerRecordId: 'unrelated-record', payload: { unrelated: true },
      retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
        tenantId, referenceKind: 'canonical', sourceType: 'public_web', sourceId: 'unrelated-record',
        claim: 'Unrelated evidence must not leak into a candidate snapshot.', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.2,
      },
    })
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...fixture, evidence: [...fixture.evidence, unrelated],
    }))

    await expect(withTenantTransaction(context(), (tx) => store.getCandidateSnapshot(tx, fixture.candidates[0]!.id)))
      .resolves.toEqual({ candidate: fixture.candidates[0], evidence: [...fixture.evidence].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0) })
  })

  it('binds a completed discovery run to its durable request', async () => {
    const fixture = discoveryFixture(tenantId, '-bound')
    const discoveryRequestId = await createDiscoveryRequest(tenantId, '-bound')

    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...fixture,
      discoveryRequestId,
    }))

    await expect(admin.buyerDiscoveryRun.findUniqueOrThrow({
      where: { id: fixture.run.id },
      select: { discoveryRequestId: true },
    })).resolves.toEqual({ discoveryRequestId })
  })

  it('rejects a request from another tenant before writing discovery evidence', async () => {
    const outsider = await admin.tenant.create({ data: {
      slug: `discovery-request-outsider-${randomUUID()}`, name: 'Discovery request outsider', createdById: actorId,
    } })
    const discoveryRequestId = await createDiscoveryRequest(outsider.id, '-foreign')
    const fixture = discoveryFixture(tenantId, '-foreign')

    await expect(withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...fixture,
      discoveryRequestId,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_NOT_FOUND' })
    await expect(admin.buyerDiscoveryRawEvidence.count({
      where: { id: { in: fixture.evidence.map(({ id }) => id) } },
    })).resolves.toBe(0)
  })

  it('rejects a second distinct run for the same durable request', async () => {
    const discoveryRequestId = await createDiscoveryRequest(tenantId, '-single-run')
    const first = discoveryFixture(tenantId, '-single-run-first')
    const second = discoveryFixture(tenantId, '-single-run-second')
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), { ...first, discoveryRequestId }))

    await expect(withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...second,
      discoveryRequestId,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_RUN_MISMATCH' })
  })

  it('rejects changing or adding a durable request binding during replay', async () => {
    const firstRequestId = await createDiscoveryRequest(tenantId, '-replay-first')
    const secondRequestId = await createDiscoveryRequest(tenantId, '-replay-second')
    const bound = discoveryFixture(tenantId, '-replay-bound')
    const unbound = discoveryFixture(tenantId, '-replay-unbound')
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...bound,
      discoveryRequestId: firstRequestId,
    }))
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), unbound))

    await expect(withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...bound,
      discoveryRequestId: secondRequestId,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_RUN_MISMATCH' })
    await expect(withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...unbound,
      discoveryRequestId: secondRequestId,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_RUN_MISMATCH' })
  })

  it('rejects mixed-tenant raw evidence before any graph row is persisted', async () => {
    const fixture = discoveryFixture(tenantId)
    const foreignEvidence = createRawDiscoveryEvidence({
      tenantId: 'foreign-tenant', providerId: 'outscraper', providerRecordId: 'foreign', payload: { name: 'Foreign' },
      retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
        tenantId: 'foreign-tenant', referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'foreign',
        claim: 'Foreign listing', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.9,
      },
    })
    await expect(withTenantTransaction(context(), (tx) => store.persist(tx, context(), {
      ...fixture, evidence: [...fixture.evidence, foreignEvidence],
    }))).rejects.toMatchObject({ code: 'DISCOVERY_SCOPE_MISMATCH' })
  })

  it('lets PostgreSQL enforce append-only discovery artifacts and tenant RLS', async () => {
    const fixture = discoveryFixture(tenantId)
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), fixture))
    await expect(admin.buyerDiscoveryRun.update({
      where: { id: fixture.run.id }, data: { searchStrategyVersion: 'mutated' },
    })).rejects.toThrow('buyer_discovery_runs is append-only')
    const outsider = await admin.tenant.create({ data: {
      slug: `discovery-outsider-${randomUUID()}`, name: 'Outsider', createdById: actorId,
    } })
    const outsiderContext: TenantTransactionContext = { tenantId: outsider.id, actorId, requestId: randomUUID() }
    await expect(withTenantTransaction(outsiderContext, (tx) => store.getRun(tx, fixture.run.id))).resolves.toBeNull()
    await expect(withTenantTransaction(outsiderContext, (tx) => store.getCandidateSnapshot(tx, fixture.candidates[0]!.id))).resolves.toBeNull()
  })

  it('lets the worker role read an exact snapshot while rejecting discovery writes', async () => {
    const fixture = discoveryFixture(tenantId, '-worker-read')
    await withTenantTransaction(context(), (tx) => store.persist(tx, context(), fixture))
    const worker = createDatabaseClient(getPostgres16Fixture().urls.worker)
    try {
      const snapshot = await worker.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
        await tx.$queryRaw`SELECT set_config('app.actor_id', ${actorId}, true)`
        await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`
        return store.getCandidateSnapshot(tx, fixture.candidates[0]!.id)
      })
      expect(snapshot).toEqual({
        candidate: fixture.candidates[0],
        evidence: [...fixture.evidence].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
      })
      await expect(worker.buyerDiscoveryCandidate.create({ data: {
        id: `candidate-company:${'f'.repeat(64)}`, tenantId, discoveryRunId: fixture.run.id,
        fingerprint: 'f'.repeat(64), discoveredAt: new Date('2026-08-10T00:01:00.000Z'), warnings: [],
      } })).rejects.toThrow()
    } finally {
      await worker.$disconnect()
    }
  })

  it('grants discovery authoring only to the app role and read access to the worker role', async () => {
    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    try {
      const privileges = await Promise.all([app, worker].map((client) => client.$queryRaw<Array<{
        canSelect: boolean
        canInsert: boolean
        canUpdate: boolean
        canDelete: boolean
      }>>`
        SELECT
          has_table_privilege(current_user, 'buyer_discovery_candidates', 'SELECT') AS "canSelect",
          has_table_privilege(current_user, 'buyer_discovery_candidates', 'INSERT') AS "canInsert",
          has_table_privilege(current_user, 'buyer_discovery_candidates', 'UPDATE') AS "canUpdate",
          has_table_privilege(current_user, 'buyer_discovery_candidates', 'DELETE') AS "canDelete"
      `))
      expect(privileges).toEqual([
        [{ canSelect: true, canInsert: true, canUpdate: false, canDelete: false }],
        [{ canSelect: true, canInsert: false, canUpdate: false, canDelete: false }],
      ])
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  function context(): TenantTransactionContext {
    return { tenantId, actorId, requestId: randomUUID() }
  }

  async function createDiscoveryRequest(requestTenantId: string, suffix: string): Promise<string> {
    const id = randomUUID()
    const job = await admin.backgroundJob.create({ data: {
      tenantId: requestTenantId,
      type: 'buyer.discovery.v1',
      businessKey: `discovery-store-request:${id}`,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { discoveryRequestId: id },
    } })
    await admin.buyerDiscoveryRequest.create({ data: {
      id,
      tenantId: requestTenantId,
      backgroundJobId: job.id,
      requestedById: actorId,
      schemaVersion: 'buyer-discovery/request-v1',
      requestFingerprint: 'e'.repeat(64),
      productQualificationProfileVersion: `profile/1${suffix}`,
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: `buyer-search/1${suffix}`,
      searchStrategyFingerprint: 'b'.repeat(64),
      requestedAt: new Date('2026-08-11T01:00:00.000Z'),
      providerPlan: [],
    } })
    return id
  }
})

function discoveryFixture(tenantId: string, suffix = '') {
  const first = createRawDiscoveryEvidence({
    tenantId, providerId: 'importyeti', providerRecordId: `buyer-1${suffix}`, payload: { importer: `Acme Importers${suffix}`, country: 'US' },
    retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
      tenantId, referenceKind: 'canonical', sourceType: 'trade', sourceId: `buyer-1${suffix}`,
      claim: 'Acme Importers is an observed buyer.', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.91,
    },
  })
  const second = createRawDiscoveryEvidence({
    tenantId, providerId: 'outscraper', providerRecordId: `listing-1${suffix}`, payload: { name: `Acme Importers${suffix}`, country: 'US' },
    retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
      tenantId, referenceKind: 'canonical', sourceType: 'public_business', sourceId: `listing-1${suffix}`,
      claim: 'Acme Importers has a public US listing.', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.85,
    },
  })
  const run = createDiscoveryRunDefinition({
    evidence: [first, second], draft: {
      tenantId, productQualificationProfileVersion: 'profile/1', productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'buyer-search/1', searchStrategyFingerprint: 'b'.repeat(64),
      startedAt: '2026-08-10T00:00:00.000Z', completedAt: '2026-08-10T00:01:00.000Z', warnings: [],
      providerRequests: [
        { tenantId, providerId: 'importyeti', providerRequestId: `request-1${suffix}`, requestFingerprint: 'c'.repeat(64), requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [{ tenantId, rawEvidenceId: first.id }] },
        { tenantId, providerId: 'outscraper', providerRequestId: `request-2${suffix}`, requestFingerprint: 'd'.repeat(64), requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [{ tenantId, rawEvidenceId: second.id }] },
      ],
    },
  })
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run, evidence: [first, second], draft: {
      tenantId, discoveryRunId: run.id, discoveredAt: '2026-08-10T00:01:00.000Z', warnings: [],
      providerIdentities: [{
        tenantId, providerId: 'importyeti', state: 'OBSERVED', confidence: 0.91, providerTradeBuyerId: `buyer-1${suffix}`,
        evidenceRefs: [{ tenantId, rawEvidenceId: first.id }], provenance: { evidenceRefs: [{ tenantId, rawEvidenceId: first.id }] },
      }],
      facts: [
        { key: 'company.isManufacturer', state: 'OBSERVED', value: false, explanation: 'The listing identifies an importer.', evidenceRefs: [{ tenantId, rawEvidenceId: first.id }] },
        { key: 'company.annualSpend', state: 'UNKNOWN', explanation: 'No structured spend record was supplied.', evidenceRefs: [] },
      ],
      conflicts: [{ field: 'company.name', severity: 'low', resolution: 'visible', explanation: 'Provider spelling differs.', evidenceRefs: [{ tenantId, rawEvidenceId: first.id }, { tenantId, rawEvidenceId: second.id }] }],
      provenance: { tenantId, discoveryRunId: run.id, evidenceRefs: [{ tenantId, rawEvidenceId: first.id }, { tenantId, rawEvidenceId: second.id }] },
    },
  })
  return { evidence: [first, second], run, candidates: [candidate] }
}
