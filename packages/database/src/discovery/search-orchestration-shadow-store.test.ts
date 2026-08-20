import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { SearchOrchestrationShadowStore } from './search-orchestration-shadow-store.js'

const HASH = 'a'.repeat(64)

describe('SearchOrchestrationShadowStore PostgreSQL persistence', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const store = new SearchOrchestrationShadowStore(worker)
  let tenantId: string
  let otherTenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `shadow-store-${randomUUID()}@aivoya.local`, displayName: 'Shadow store actor',
    } })
    const [tenant, otherTenant] = await Promise.all([
      admin.tenant.create({ data: { slug: `shadow-${randomUUID()}`, name: 'Shadow tenant', createdById: actor.id } }),
      admin.tenant.create({ data: { slug: `shadow-other-${randomUUID()}`, name: 'Other shadow tenant', createdById: actor.id } }),
    ])
    tenantId = tenant.id
    otherTenantId = otherTenant.id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('replays the same provider attempt without duplicating evidence', async () => {
    const input = fixtureInput()

    const first = await store.persist(input)
    const second = await store.persist(input)

    expect(first.replayed).toBe(false)
    expect(second.replayed).toBe(true)
    expect(await admin.searchOrchestrationShadowProviderAttempt.count({ where: { tenantId } })).toBe(3)
    expect(await admin.searchOrchestrationShadowRawEvidenceReference.count({ where: { tenantId } })).toBe(2)
    expect(await admin.searchOrchestrationShadowEntityResolutionDecision.count({ where: { tenantId } })).toBe(1)
    expect(await admin.searchOrchestrationShadowTradeSnapshot.count({ where: { tenantId } })).toBe(1)
    expect(await admin.searchOrchestrationShadowLegacyComparisonResult.count({ where: { tenantId } })).toBe(1)
  })

  it('rejects evidence from another tenant', async () => {
    const input = fixtureInput()

    await expect(store.persist({
      ...input,
      evidence: [{ ...input.evidence[0]!, tenantId: otherTenantId }],
    })).rejects.toThrow('tenant')
  })

  it('rejects decisions whose evidence is outside the shadow run closure', async () => {
    const input = fixtureInput()

    await expect(store.persist({
      ...input,
      resolutionDecisions: [{ ...input.resolutionDecisions[0]!, evidenceIds: ['missing-evidence'] }],
    })).rejects.toThrow('evidence')
  })

  it('rejects child telemetry for a provider request without an attempt', async () => {
    const input = fixtureInput()

    await expect(store.persist({
      ...input,
      legacyComparisons: [{ ...input.legacyComparisons[0]!, providerRequestId: 'orphan-request' }],
    })).rejects.toThrow('provider request')
  })

  it('rejects a replay whose telemetry payload differs', async () => {
    const input = fixtureInput()
    await store.persist(input)

    await expect(store.persist({
      ...input,
      providerOutcomes: [{ ...input.providerOutcomes[0]!, outcome: 'FAILED' }, ...input.providerOutcomes.slice(1)],
    })).rejects.toThrow('identity conflict')
  })

  function fixtureInput() {
    const shadowRunId = `shadow-${randomUUID()}`
    const providerRequestId = `request-${randomUUID()}`
    return {
      tenantId,
      shadowRunId,
      jobId: randomUUID(),
      requestFingerprint: HASH,
      startedAt: new Date('2026-08-20T00:00:00.000Z'),
      providerOutcomes: [
        ...['outscraper', 'apollo_organizations', 'trade'].map((providerId, index) => ({
          providerId,
          providerRequestId: `${providerRequestId}-${index}`,
          outcome: 'SUCCEEDED',
          observedAt: new Date(`2026-08-20T00:0${index}:00.000Z`),
          rawPayloadSha256: HASH,
        })),
      ],
      evidence: [
        { tenantId, canonicalEvidenceId: `evidence-${randomUUID()}`, providerId: 'outscraper', providerRequestId: `${providerRequestId}-0`, rawPayloadSha256: HASH },
        { tenantId, canonicalEvidenceId: `evidence-${randomUUID()}`, providerId: 'trade', providerRequestId: `${providerRequestId}-2`, rawPayloadSha256: HASH },
      ],
      resolutionDecisions: [{
        decisionKey: 'company-1', providerId: 'outscraper', providerRequestId: `${providerRequestId}-0`,
        decision: 'MERGED', duplicateOfEntityId: 'company-1', evidenceIds: [],
      }],
      tradeSnapshots: [{
        providerId: 'trade', providerRequestId: `${providerRequestId}-2`, companyId: randomUUID(),
        evaluatedAt: '2026-08-20T00:00:00.000Z', trend: 'stable', activeBuyingIntent: 'UNKNOWN', confidence: 0.8,
        evidenceRefs: [], gaps: [],
      }],
      legacyComparisons: [{
        comparisonKey: 'legacy-candidate-1', providerId: 'outscraper', providerRequestId: `${providerRequestId}-0`,
        outcome: 'MATCH', evidenceIds: [],
      }],
    } as const
  }
})
