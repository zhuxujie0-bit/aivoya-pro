import { describe, expect, it } from 'vitest'

import {
  LIEYING_DISCOVER_BUYERS_SKILL_ID,
  LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
  lieyingDiscoverBuyersInputSchema,
  lieyingEnrichBuyerContactsInputSchema,
  fromLieyingDiscoverBuyersInputManifest,
  toLieyingDiscoverBuyersInputManifest,
  fromLieyingEnrichBuyerContactsInputManifest,
  toLieyingEnrichBuyerContactsInputManifest,
  fromLieyingDiscoverBuyersResultManifest,
  fromLieyingEnrichBuyerContactsResultManifest,
  lieyingCandidateCompanySetArtifactSchema,
  lieyingDiscoverBuyersResultSchema,
  lieyingEnrichedContactSetArtifactSchema,
  lieyingEnrichBuyerContactsResultSchema,
  toLieyingDiscoverBuyersResultManifest,
  toLieyingEnrichBuyerContactsResultManifest,
} from '../lieying-discover-enrich.js'

describe('Lieying discover/enrich contracts (RED)', () => {
  it('declares both public Skill boundaries', () => {
    expect(LIEYING_DISCOVER_BUYERS_SKILL_ID).toBe('lieying/discover-buyers')
    expect(LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID).toBe('lieying/enrich-buyer-contacts')
    expect(lieyingDiscoverBuyersInputSchema).toBeDefined()
    expect(lieyingEnrichBuyerContactsInputSchema).toBeDefined()
  })

  it('keeps the Discover input adapter snake_case and exact on round-trip', () => {
    const input = lieyingDiscoverBuyersInputSchema.parse({
      context: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        actorId: '22222222-2222-4222-8222-222222222222',
        agentId: 'lieying',
        agentRunId: '33333333-3333-4333-8333-333333333333',
        skillRunId: '44444444-4444-4444-8444-444444444444',
        productProfileVersion: 'product-profile/1.0.0',
        productProfileFingerprint: 'b'.repeat(64),
        idempotencyKey: 'discover-contract-test',
        asOf: '2026-08-14T00:00:00.000Z',
      },
      data: {
        strategyArtifact: {
          artifactId: 'strategy-1', artifactType: 'buyer_search_strategy', schemaVersion: 'buyer-search-strategy/v1', version: 'buyer-search-strategy/1.0.0', fingerprint: 'a'.repeat(64), contentFingerprint: 'c'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'product-1',
        },
        responseFixtureIds: ['response-1'],
        expectedResponses: [{
          fixtureId: 'response-1', adapterId: 'trade-index-normalized/1', adapterVersion: '1.0.0', policyVersion: 'license/1', providerId: 'trade-index', providerRequestId: 'request-1', requestFingerprint: 'd'.repeat(64), requestedAt: '2026-08-13T00:00:00.000Z', idempotencyKey: 'discover-1',
        }],
        budget: { maxProviderCalls: 1, maxResults: 10, maxCredits: 10 },
      },
      evidenceRefs: [],
    })
    const manifest = toLieyingDiscoverBuyersInputManifest(input) as Record<string, unknown>
    expect(manifest.data).toMatchObject({
      strategy_artifact: { artifact_id: 'strategy-1', content_fingerprint: 'c'.repeat(64) },
      response_fixture_ids: ['response-1'],
      budget: { max_provider_calls: 1, max_results: 10, max_credits: 10 },
    })
    expect(JSON.stringify(manifest.data)).not.toContain('strategyArtifact')
    expect(fromLieyingDiscoverBuyersInputManifest(manifest)).toEqual(input)
  })

  it('keeps completed Discover and Enrich result adapters exact on round-trip', () => {
    const discoverArtifact = lieyingCandidateCompanySetArtifactSchema.parse({
      artifactId: 'candidate-set-1', artifactType: 'candidate_company_set', schemaVersion: 'candidate-company-set/v1', version: '1.0.0', fingerprint: 'a'.repeat(64), contentFingerprint: 'a'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'discovery-run-1',
      productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), searchStrategyVersion: 'buyer-search-strategy/1.0.0', searchStrategyFingerprint: 'c'.repeat(64), discoveryRunId: 'discovery-run-1',
      candidates: [{ id: 'candidate-1', fingerprint: 'd'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', companyName: 'Northstar Pumps', domains: ['northstar.example'], providerIdentityKeys: ['trade-index:buyer-1'], sourceCandidateIds: ['candidate-1'], facts: [{ key: 'country', state: 'OBSERVED', value: 'US', evidenceIds: ['ev-1'] }], evidenceIds: ['ev-1'] }],
      deduplicationGroups: [], conflicts: [], providerUsage: [{ providerId: 'trade-index', providerRequestId: 'request-1', adapterId: 'trade-index-normalized/1', usage: { providerCalls: 1, resultCount: 1, credits: 1, state: 'OK' } }], evidenceIds: ['ev-1'], warnings: [],
    })
    const discoverResult = lieyingDiscoverBuyersResultSchema.parse({ status: 'completed', skillId: 'lieying/discover-buyers', data: { artifact: discoverArtifact, discoveryRunId: 'discovery-run-1', warnings: [] }, evidenceRefs: [{ id: 'ev-1', tenantId: '11111111-1111-4111-8111-111111111111', referenceKind: 'canonical_external', sourceType: 'public_business', sourceId: 'trade-index', claim: 'Buyer observed.', capturedAt: '2026-08-14T00:00:00.000Z', confidence: 0.8, critical: false }], telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'test/1', promptVersion: 'none/1' }, nextHandoffs: ['lieying/verify-company-identity'] })
    const discoverManifest = toLieyingDiscoverBuyersResultManifest(discoverResult)
    expect((discoverManifest.data as Record<string, unknown>).artifact).toHaveProperty('product_profile_version')
    expect(fromLieyingDiscoverBuyersResultManifest(discoverManifest)).toEqual(discoverResult)

    const enrichArtifact = lieyingEnrichedContactSetArtifactSchema.parse({
      artifactId: 'contact-set-1', artifactType: 'enriched_contact_set', schemaVersion: 'enriched-contact-set/v1', version: '1.0.0', fingerprint: 'e'.repeat(64), contentFingerprint: 'e'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'company-1', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), resolvedCompanyId: 'company-1', verifiedCompanyArtifactId: 'verified-company-1', verifiedCompanyFingerprint: 'f'.repeat(64), companyDomain: 'northstar.example', providerIdentityKeys: ['contact-index:company-1'], suppression: { state: 'UNKNOWN', evidenceIds: [] }, contacts: [{ contactId: 'contact-1', providerContactId: 'provider-contact-1', displayName: 'Riley Chen', title: 'Procurement Director', role: 'purchasing', employerState: 'CURRENT', reachability: [{ type: 'email', state: 'CURRENT', verified: true, addressFingerprint: '1'.repeat(64), evidenceIds: ['ev-1'] }], evidenceIds: ['ev-1'], warnings: [] }], conflicts: [], evidenceIds: ['ev-1'], warnings: [],
    })
    const enrichResult = lieyingEnrichBuyerContactsResultSchema.parse({ status: 'completed', skillId: 'lieying/enrich-buyer-contacts', data: { artifact: enrichArtifact, resolvedCompanyId: 'company-1', warnings: [] }, evidenceRefs: [{ id: 'ev-1', tenantId: '11111111-1111-4111-8111-111111111111', referenceKind: 'canonical_external', sourceType: 'public_business', sourceId: 'contact-index', claim: 'Current purchasing contact observed.', capturedAt: '2026-08-14T00:00:00.000Z', confidence: 0.8, critical: false }], telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'test/1', promptVersion: 'none/1' }, nextHandoffs: ['zhiyin/score-buyer-opportunity'] })
    const enrichManifest = toLieyingEnrichBuyerContactsResultManifest(enrichResult)
    expect((enrichManifest.data as Record<string, unknown>).artifact).toHaveProperty('resolved_company_id')
    expect(fromLieyingEnrichBuyerContactsResultManifest(enrichManifest)).toEqual(enrichResult)
  })

  it('keeps terminal and diagnostic result adapters exact for every state', () => {
    const evidenceRef = { id: 'ev-state-1', tenantId: '11111111-1111-4111-8111-111111111111', referenceKind: 'canonical_external' as const, sourceType: 'public_business' as const, sourceId: 'normalized', claim: 'State receipt evidence.', capturedAt: '2026-08-14T00:00:00.000Z', confidence: 0.5, critical: false }
    for (const status of ['needs_review', 'stopped', 'failed'] as const) {
      const evidenceRefs = status === 'needs_review' ? [evidenceRef] : []
      const data = { reasonCode: `state_${status}`, summary: 'Deterministic terminal receipt.', evidenceIds: status === 'needs_review' ? ['ev-state-1'] : [] }
      const discoverResult = lieyingDiscoverBuyersResultSchema.parse({ status, skillId: 'lieying/discover-buyers', data, evidenceRefs, telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'test/1', promptVersion: 'none/1' }, nextHandoffs: [], ...(status === 'failed' ? { error: { code: 'STATE_FAILED', message: 'safe failure', retryable: false } } : {}) })
      expect(fromLieyingDiscoverBuyersResultManifest(toLieyingDiscoverBuyersResultManifest(discoverResult))).toEqual(discoverResult)
      const enrichResult = lieyingEnrichBuyerContactsResultSchema.parse({ status, skillId: 'lieying/enrich-buyer-contacts', data, evidenceRefs, telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'test/1', promptVersion: 'none/1' }, nextHandoffs: [], ...(status === 'failed' ? { error: { code: 'STATE_FAILED', message: 'safe failure', retryable: false } } : {}) })
      expect(fromLieyingEnrichBuyerContactsResultManifest(toLieyingEnrichBuyerContactsResultManifest(enrichResult))).toEqual(enrichResult)
    }
  })

  it('requires an input-side expected identity per normalized discover response and binds it exactly', () => {
    const base = {
      context: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        actorId: '22222222-2222-4222-8222-222222222222',
        agentId: 'lieying',
        agentRunId: '33333333-3333-4333-8333-333333333333',
        skillRunId: '44444444-4444-4444-8444-444444444444',
        productProfileVersion: 'product-profile/1.0.0',
        productProfileFingerprint: 'b'.repeat(64),
        idempotencyKey: 'discover-expectation',
        asOf: '2026-08-14T00:00:00.000Z',
      },
      data: {
        strategyArtifact: {
          artifactId: 'strategy-1', artifactType: 'buyer_search_strategy', schemaVersion: 'buyer-search-strategy/v1', version: 'buyer-search-strategy/1.0.0', fingerprint: 'a'.repeat(64), contentFingerprint: 'c'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'product-1',
        },
        responseFixtureIds: ['response-1'],
        expectedResponses: [{
          fixtureId: 'response-1',
          adapterId: 'trade-index-normalized/1',
          adapterVersion: '1.0.0',
          policyVersion: 'license/1',
          providerId: 'trade-index',
          providerRequestId: 'request-1',
          requestFingerprint: 'd'.repeat(64),
          requestedAt: '2026-08-13T00:00:00.000Z',
          idempotencyKey: 'discover-1',
        }],
        budget: { maxProviderCalls: 1, maxResults: 10, maxCredits: 10 },
      },
      evidenceRefs: [],
    }
    const input = lieyingDiscoverBuyersInputSchema.parse(base)
    const manifest = toLieyingDiscoverBuyersInputManifest(input) as Record<string, unknown>
    expect((manifest.data as Record<string, unknown>).expected_responses).toMatchObject([{ fixture_id: 'response-1', adapter_id: 'trade-index-normalized/1', request_fingerprint: 'd'.repeat(64), idempotency_key: 'discover-1' }])
    expect(fromLieyingDiscoverBuyersInputManifest(manifest)).toEqual(input)
    const misaligned = JSON.parse(JSON.stringify(base)) as typeof base
    misaligned.data.expectedResponses[0]!.fixtureId = 'response-2'
    expect(() => lieyingDiscoverBuyersInputSchema.parse(misaligned)).toThrow()
    const unsigned = JSON.parse(JSON.stringify(base)) as Record<string, unknown>
    delete (unsigned.data as Record<string, unknown>).expectedResponses
    expect(() => lieyingDiscoverBuyersInputSchema.parse(unsigned)).toThrow()
  })

  it('requires trusted candidate lineage and a strategy-bound expected response for enrich', () => {
    const base = {
      context: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        actorId: '22222222-2222-4222-8222-222222222222',
        agentId: 'lieying',
        agentRunId: '33333333-3333-4333-8333-333333333333',
        skillRunId: '44444444-4444-4444-8444-444444444444',
        productProfileVersion: 'product-profile/1.0.0',
        productProfileFingerprint: 'b'.repeat(64),
        idempotencyKey: 'enrich-expectation',
        asOf: '2026-08-14T00:00:00.000Z',
      },
      data: {
        verifiedCompanyArtifact: {
          artifactId: 'verified-1', artifactType: 'verified_company_identity', schemaVersion: 'verified-company-identity/v1', version: '1.0.0', fingerprint: 'a'.repeat(64), contentFingerprint: 'c'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'company-1', evidenceIds: ['ev-1'],
        },
        candidateArtifact: {
          artifactId: 'candidate-1', artifactType: 'candidate_company', schemaVersion: 'candidate-company/v1', version: '1.0.0', fingerprint: 'd'.repeat(64), contentFingerprint: 'e'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'candidate-company:1', rawEvidenceIds: ['ev-1'],
        },
        responseFixtureIds: ['contact-response-1'],
        expectedResponse: {
          fixtureId: 'contact-response-1',
          adapterId: 'contact-index-normalized/1',
          adapterVersion: '1.0.0',
          policyVersion: 'license/1',
          providerId: 'contact-index',
          providerRequestId: 'contact-request-1',
          requestFingerprint: 'f'.repeat(64),
          requestedAt: '2026-08-13T00:00:00.000Z',
          idempotencyKey: 'enrich-1',
          strategyVersion: 'buyer-search-strategy/1.0.0',
          strategyFingerprint: '1'.repeat(64),
        },
        suppression: { state: 'UNKNOWN', evidenceIds: [] },
      },
      evidenceRefs: [{ id: 'ev-1', tenantId: '11111111-1111-4111-8111-111111111111', referenceKind: 'canonical_external', sourceType: 'public_business', sourceId: 'normalized', claim: 'Lineage evidence.', capturedAt: '2026-08-13T00:00:00.000Z', confidence: 0.8, critical: false }],
    }
    const input = lieyingEnrichBuyerContactsInputSchema.parse(base)
    const manifest = toLieyingEnrichBuyerContactsInputManifest(input) as Record<string, unknown>
    const data = manifest.data as Record<string, unknown>
    expect(data.candidate_artifact).toMatchObject({ artifact_id: 'candidate-1', raw_evidence_ids: ['ev-1'] })
    expect(data.expected_response).toMatchObject({ strategy_fingerprint: '1'.repeat(64), policy_version: 'license/1' })
    expect(data.suppression).toMatchObject({ state: 'UNKNOWN' })
    expect(data).not.toHaveProperty('company_domain')
    expect(fromLieyingEnrichBuyerContactsInputManifest(manifest)).toEqual(input)
    const selfReported = JSON.parse(JSON.stringify(base)) as Record<string, unknown>
    ;(selfReported.data as Record<string, unknown>).companyDomain = 'caller.example'
    expect(() => lieyingEnrichBuyerContactsInputSchema.parse(selfReported)).toThrow()
    const activeSuppression = JSON.parse(JSON.stringify(base)) as Record<string, unknown>
    ;((activeSuppression.data as Record<string, unknown>).suppression as Record<string, unknown>).state = 'ACTIVE'
    expect(() => lieyingEnrichBuyerContactsInputSchema.parse(activeSuppression)).toThrow()
  })

  it('requires preserved candidate facts and lineage provider identity keys in artifacts', () => {
    const candidateSet = {
      artifactId: 'candidate-set-1', artifactType: 'candidate_company_set', schemaVersion: 'candidate-company-set/v1', version: '1.0.0', fingerprint: 'a'.repeat(64), contentFingerprint: 'a'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'discovery-run-1',
      productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), searchStrategyVersion: 'buyer-search-strategy/1.0.0', searchStrategyFingerprint: 'c'.repeat(64), discoveryRunId: 'discovery-run-1',
      candidates: [{ id: 'candidate-1', fingerprint: 'd'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', companyName: 'Northstar Pumps', domains: ['northstar.example'], providerIdentityKeys: ['trade-index:buyer-1'], sourceCandidateIds: ['candidate-1'], evidenceIds: ['ev-1'], facts: [{ key: 'country', state: 'OBSERVED', value: 'US', evidenceIds: ['ev-1'] }, { key: 'lastTradeActivity', state: 'OBSERVED', value: '2026-06', evidenceIds: ['ev-1'] }] }],
      deduplicationGroups: [], conflicts: [], providerUsage: [{ providerId: 'trade-index', providerRequestId: 'request-1', adapterId: 'trade-index-normalized/1', usage: { providerCalls: 1, resultCount: 1, credits: 1, state: 'OK' } }], evidenceIds: ['ev-1'], warnings: [],
    }
    const parsed = lieyingCandidateCompanySetArtifactSchema.parse(candidateSet)
    expect(parsed.candidates[0]!.facts).toHaveLength(2)
    const withoutFacts = JSON.parse(JSON.stringify(candidateSet)) as Record<string, unknown>
    delete ((withoutFacts.candidates as Record<string, unknown>[])[0])!.facts
    expect(() => lieyingCandidateCompanySetArtifactSchema.parse(withoutFacts)).toThrow()

    const contactSet = {
      artifactId: 'contact-set-1', artifactType: 'enriched_contact_set', schemaVersion: 'enriched-contact-set/v1', version: '1.0.0', fingerprint: 'e'.repeat(64), contentFingerprint: 'e'.repeat(64), tenantId: '11111111-1111-4111-8111-111111111111', entityId: 'company-1', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), resolvedCompanyId: 'company-1', verifiedCompanyArtifactId: 'verified-company-1', verifiedCompanyFingerprint: 'f'.repeat(64), companyDomain: 'northstar.example',
      providerIdentityKeys: ['contact-index:company-1'],
      suppression: { state: 'UNKNOWN', evidenceIds: [] },
      contacts: [{ contactId: 'contact-1', providerContactId: 'provider-contact-1', displayName: 'Riley Chen', title: 'Procurement Director', role: 'purchasing', employerState: 'CURRENT', reachability: [{ type: 'email', state: 'CURRENT', verified: true, addressFingerprint: '1'.repeat(64), evidenceIds: ['ev-1'] }], evidenceIds: ['ev-1'], warnings: [] }], conflicts: [], evidenceIds: ['ev-1'], warnings: [],
    }
    const parsedContactSet = lieyingEnrichedContactSetArtifactSchema.parse(contactSet)
    expect(parsedContactSet.providerIdentityKeys).toEqual(['contact-index:company-1'])
    expect(parsedContactSet.suppression).toEqual({ state: 'UNKNOWN', evidenceIds: [] })
    const withoutLineage = JSON.parse(JSON.stringify(contactSet)) as Record<string, unknown>
    delete withoutLineage.providerIdentityKeys
    expect(() => lieyingEnrichedContactSetArtifactSchema.parse(withoutLineage)).toThrow()
    const withoutSuppression = JSON.parse(JSON.stringify(contactSet)) as Record<string, unknown>
    delete withoutSuppression.suppression
    expect(() => lieyingEnrichedContactSetArtifactSchema.parse(withoutSuppression)).toThrow()
  })

  it('keeps explicit suppression states in terminal and diagnostic result data', () => {
    const evidenceRef = { id: 'ev-sup-1', tenantId: '11111111-1111-4111-8111-111111111111', referenceKind: 'canonical_external' as const, sourceType: 'public_business' as const, sourceId: 'normalized', claim: 'Suppression observation.', capturedAt: '2026-08-14T00:00:00.000Z', confidence: 0.5, critical: false }
    const stopped = lieyingEnrichBuyerContactsResultSchema.parse({ status: 'stopped', skillId: 'lieying/enrich-buyer-contacts', data: { reasonCode: 'suppression_active', summary: 'Explicit suppression observed.', evidenceIds: [], suppression: { state: 'CURRENT', evidenceIds: ['ev-sup-1'] } }, evidenceRefs: [], telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'test/1', promptVersion: 'none/1' }, nextHandoffs: [] })
    expect(fromLieyingEnrichBuyerContactsResultManifest(toLieyingEnrichBuyerContactsResultManifest(stopped))).toEqual(stopped)
    const review = lieyingEnrichBuyerContactsResultSchema.parse({ status: 'needs_review', skillId: 'lieying/enrich-buyer-contacts', data: { reasonCode: 'suppression_not_clear', summary: 'Suppression state is not current.', evidenceIds: ['ev-sup-1'], suppression: { state: 'STALE', evidenceIds: ['ev-sup-1'] } }, evidenceRefs: [evidenceRef], telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'test/1', promptVersion: 'none/1' }, nextHandoffs: [] })
    expect(fromLieyingEnrichBuyerContactsResultManifest(toLieyingEnrichBuyerContactsResultManifest(review))).toEqual(review)
  })
})
