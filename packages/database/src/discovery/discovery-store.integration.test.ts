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
})

function discoveryFixture(tenantId: string) {
  const first = createRawDiscoveryEvidence({
    tenantId, providerId: 'importyeti', providerRecordId: 'buyer-1', payload: { importer: 'Acme Importers', country: 'US' },
    retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
      tenantId, referenceKind: 'canonical', sourceType: 'trade', sourceId: 'buyer-1',
      claim: 'Acme Importers is an observed buyer.', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.91,
    },
  })
  const second = createRawDiscoveryEvidence({
    tenantId, providerId: 'outscraper', providerRecordId: 'listing-1', payload: { name: 'Acme Importers', country: 'US' },
    retrievedAt: '2026-08-10T00:00:00.000Z', evidence: {
      tenantId, referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'listing-1',
      claim: 'Acme Importers has a public US listing.', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 0.85,
    },
  })
  const run = createDiscoveryRunDefinition({
    evidence: [first, second], draft: {
      tenantId, productQualificationProfileVersion: 'profile/1', productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'buyer-search/1', searchStrategyFingerprint: 'b'.repeat(64),
      startedAt: '2026-08-10T00:00:00.000Z', completedAt: '2026-08-10T00:01:00.000Z', warnings: [],
      providerRequests: [
        { tenantId, providerId: 'importyeti', providerRequestId: 'request-1', requestFingerprint: 'c'.repeat(64), requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [{ tenantId, rawEvidenceId: first.id }] },
        { tenantId, providerId: 'outscraper', providerRequestId: 'request-2', requestFingerprint: 'd'.repeat(64), requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [{ tenantId, rawEvidenceId: second.id }] },
      ],
    },
  })
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run, evidence: [first, second], draft: {
      tenantId, discoveryRunId: run.id, discoveredAt: '2026-08-10T00:01:00.000Z', warnings: [],
      providerIdentities: [{
        tenantId, providerId: 'importyeti', state: 'OBSERVED', confidence: 0.91, providerTradeBuyerId: 'buyer-1',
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
