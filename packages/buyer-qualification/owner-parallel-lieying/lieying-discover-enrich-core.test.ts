import { describe, expect, it } from 'vitest'

import {
  agentEvidenceRefSchema,
  buyerSearchStrategySchema,
  lieyingBuyerSearchResponseSchema,
  lieyingContactEnrichmentResponseSchema,
  type LieyingContactEnrichmentResponse,
} from '@aivoya/contracts'

import {
  createCanonicalCandidateCompany,
  createDiscoveryRunDefinition,
  createRawDiscoveryEvidence,
  discoverLieyingBuyers,
  enrichLieyingBuyerContacts,
  type LieyingEnrichCoreInput,
} from './index.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const AS_OF = '2026-08-14T00:00:00.000Z'
const CONTEXT = { tenantId: TENANT, productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), asOf: AS_OF } as const
const BUDGET = { maxProviderCalls: 10, maxResults: 100, maxCredits: 100 } as const

function makeStrategy(evidenceId: string) {
  return buyerSearchStrategySchema.parse({
    schemaVersion: 'buyer-search-strategy/v1',
    version: 'buyer-search-strategy/1.0.0',
    fingerprint: 'a'.repeat(64),
    tenantId: TENANT,
    productId: 'product-1',
    productProfileVersion: 'product-profile/1.0.0',
    productProfileFingerprint: 'b'.repeat(64),
    marketBriefVersion: 'market-brief/1.0.0',
    marketBriefFingerprint: 'c'.repeat(64),
    queryFamilies: [{ type: 'EXACT', terms: ['industrial pump'], geographyCodes: ['US'] }],
    inclusionRules: ['active importer'],
    exclusionRules: ['consumer only'],
    executionMode: 'EXECUTABLE',
    evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
    freshness: { capturedAt: AS_OF, maxAgeDays: 180 },
    assumptions: [],
    evidenceRefs: [evidenceId],
    budgets: { maxResults: 100, maxProviderCalls: 10, maxCredits: 100 },
    deduplicationKeys: ['DOMAIN', 'PROVIDER_ENTITY_ID'],
  })
}

interface CandidateSpec {
  readonly recordId: string
  readonly companyName: string
  readonly domain: string
  readonly providerCompanyId: string
  readonly country?: string
  readonly extraFacts?: ReadonlyArray<{ key: string; state: 'OBSERVED' | 'UNKNOWN'; value?: string | boolean; explanation: string }>
}

function makeCandidateWorld(spec: CandidateSpec) {
  const raw = createRawDiscoveryEvidence({
    tenantId: TENANT,
    providerId: 'trade-index',
    providerRecordId: spec.recordId,
    payload: { companyName: spec.companyName, domain: spec.domain },
    retrievedAt: AS_OF,
    evidence: {
      tenantId: TENANT,
      referenceKind: 'canonical',
      sourceType: 'public_business',
      sourceId: 'trade-index',
      claim: `${spec.companyName} observation.`,
      capturedAt: AS_OF,
      confidence: 0.9,
    },
  })
  const rawReference = { tenantId: TENANT, rawEvidenceId: raw.id }
  const run = createDiscoveryRunDefinition({
    draft: {
      tenantId: TENANT,
      productQualificationProfileVersion: 'product-profile/1.0.0',
      productQualificationProfileFingerprint: 'b'.repeat(64),
      searchStrategyVersion: 'buyer-search-strategy/1.0.0',
      searchStrategyFingerprint: 'a'.repeat(64),
      startedAt: AS_OF,
      providerRequests: [{
        tenantId: TENANT,
        providerId: 'trade-index',
        providerRequestId: `request-${spec.recordId}`,
        requestFingerprint: 'd'.repeat(64),
        requestedAt: AS_OF,
        rawEvidenceRefs: [rawReference],
      }],
      warnings: [],
    },
    evidence: [raw],
  })
  const extraFacts = (spec.extraFacts ?? []).map((fact) => ({
    key: fact.key,
    state: fact.state,
    ...(fact.value === undefined ? {} : { value: fact.value }),
    evidenceRefs: fact.state === 'UNKNOWN' ? [] : [rawReference],
    explanation: fact.explanation,
  }))
  const facts = [
    { key: 'companyName', state: 'OBSERVED' as const, value: spec.companyName, evidenceRefs: [rawReference], explanation: 'Normalized public company name.' },
    ...(spec.country ? [{ key: 'country', state: 'OBSERVED' as const, value: spec.country, evidenceRefs: [rawReference], explanation: 'Normalized location fact.' }] : []),
    { key: 'domain', state: 'OBSERVED' as const, value: spec.domain, evidenceRefs: [rawReference], explanation: 'Normalized company domain.' },
    ...extraFacts,
    { key: 'isOperating', state: 'OBSERVED' as const, value: true, evidenceRefs: [rawReference], explanation: 'Normalized operating status.' },
  ].sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run,
    evidence: [raw],
    draft: {
      tenantId: TENANT,
      resolvedCompanyId: `company-${spec.recordId}`,
      discoveryRunId: run.id,
      discoveredAt: AS_OF,
      providerIdentities: [{ tenantId: TENANT, providerId: 'trade-index', providerCompanyId: spec.providerCompanyId, state: 'OBSERVED', confidence: 0.9, evidenceRefs: [rawReference], provenance: { evidenceRefs: [rawReference] } }],
      facts,
      conflicts: [],
      provenance: { tenantId: TENANT, discoveryRunId: run.id, evidenceRefs: [rawReference] },
      warnings: [],
    },
  })
  const evidenceRef = agentEvidenceRefSchema.parse({ id: raw.id, tenantId: TENANT, referenceKind: 'canonical_external', sourceType: 'public_business', sourceId: 'trade-index', claim: `${spec.companyName} observation.`, capturedAt: AS_OF, confidence: 0.9, critical: false })
  return { raw, run, candidate, evidenceRef, rawReference }
}

function searchResponse(world: ReturnType<typeof makeCandidateWorld>, responseId: string) {
  return lieyingBuyerSearchResponseSchema.parse({
    schemaVersion: 'lieying-buyer-search-response/v1',
    responseFingerprint: 'a'.repeat(64),
    responseId,
    tenantId: TENANT,
    adapter: { adapterId: 'trade-index-normalized/1', adapterVersion: '1.0.0' },
    request: { tenantId: TENANT, providerId: 'trade-index', providerRequestId: `request-${world.raw.providerRecordId}`, requestFingerprint: 'd'.repeat(64), requestedAt: AS_OF, idempotencyKey: `idem-${responseId}` },
    strategyVersion: 'buyer-search-strategy/1.0.0',
    strategyFingerprint: 'a'.repeat(64),
    capturedAt: AS_OF,
    license: { state: 'ALLOWED', policyVersion: 'license/1' },
    usage: { providerCalls: 1, resultCount: 1, credits: 1, state: 'OK' },
    evidenceRefs: [world.evidenceRef],
    status: 'COMPLETED',
    discoveryRunId: world.run.id,
    candidates: [world.candidate],
    candidateEvidenceRefs: [world.rawReference],
  })
}

function contactEvidenceRef(id: string, expiresAt?: string) {
  return agentEvidenceRefSchema.parse({
    id,
    tenantId: TENANT,
    referenceKind: 'canonical_external',
    sourceType: 'public_business',
    sourceId: 'contact-index',
    claim: 'Contact observation.',
    capturedAt: AS_OF,
    ...(expiresAt ? { expiresAt } : {}),
    confidence: 0.9,
    critical: false,
  })
}

function contactResponse(overrides: {
  readonly contacts: readonly Record<string, unknown>[]
  readonly evidenceRef: ReturnType<typeof contactEvidenceRef>
  readonly extraEvidenceRefs?: readonly ReturnType<typeof contactEvidenceRef>[]
  readonly capturedAt?: string
  readonly expiresAt?: string
  readonly status?: 'COMPLETED' | 'PARTIAL'
}): LieyingContactEnrichmentResponse {
  const evidenceRefs = [overrides.evidenceRef, ...(overrides.extraEvidenceRefs ?? [])]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  return lieyingContactEnrichmentResponseSchema.parse({
    schemaVersion: 'lieying-contact-enrichment-response/v1',
    responseFingerprint: 'a'.repeat(64),
    responseId: 'contact-response-1',
    tenantId: TENANT,
    adapter: { adapterId: 'contact-index-normalized/1', adapterVersion: '1.0.0' },
    request: { tenantId: TENANT, providerId: 'contact-index', providerRequestId: 'contact-request-1', requestFingerprint: 'e'.repeat(64), requestedAt: AS_OF, idempotencyKey: 'enrich-1' },
    strategyVersion: 'buyer-search-strategy/1.0.0',
    strategyFingerprint: 'a'.repeat(64),
    capturedAt: overrides.capturedAt ?? AS_OF,
    ...(overrides.expiresAt ? { expiresAt: overrides.expiresAt } : {}),
    license: { state: 'ALLOWED', policyVersion: 'license/1' },
    usage: { providerCalls: 1, resultCount: 1, credits: 1, state: 'OK' },
    evidenceRefs,
    status: overrides.status ?? 'COMPLETED',
    verifiedCompanyId: 'company-1',
    verifiedCompanyFingerprint: 'c'.repeat(64),
    companyDomain: 'buyer.example',
    contacts: overrides.contacts,
  })
}

function currentContact(evidenceId: string, channels: readonly Record<string, unknown>[] = [{ type: 'email', addressFingerprint: 'f'.repeat(64), state: 'CURRENT', verified: true, evidenceIds: [evidenceId] }]) {
  return {
    contactId: 'contact-1',
    providerContactId: 'provider-contact-1',
    displayName: 'Riley Chen',
    title: 'Procurement Director',
    role: 'purchasing' as const,
    employerState: 'CURRENT' as const,
    employerCompanyId: 'company-1',
    employerDomain: 'buyer.example',
    channels,
    evidenceIds: [evidenceId],
    warnings: [],
  }
}

function enrichInput(overrides: {
  readonly response: LieyingContactEnrichmentResponse
  readonly evidenceRefs: readonly ReturnType<typeof contactEvidenceRef>[]
  readonly verifiedEvidenceIds?: readonly string[]
  readonly suppression?: { state: 'CURRENT' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED'; evidenceIds: readonly string[] }
}): LieyingEnrichCoreInput {
  return {
    context: CONTEXT,
    verifiedCompanyArtifact: {
      artifactId: 'verified-company-1',
      fingerprint: 'c'.repeat(64),
      resolvedCompanyId: 'company-1',
      evidenceIds: overrides.verifiedEvidenceIds ?? [overrides.evidenceRefs[0]!.id],
      lineageEvidenceIds: [],
      canonicalDomain: 'buyer.example',
      providerIdentityKeys: ['contact-index:company-1'],
    },
    response: overrides.response,
    evidenceRefs: overrides.evidenceRefs,
    ...(overrides.suppression ? { suppression: overrides.suppression } : {}),
  }
}

describe('Lieying discover core evidence-backed fact preservation', () => {
  it('preserves normalized location, trade and public-business facts with evidence and invents nothing', () => {
    const world = makeCandidateWorld({
      recordId: 'buyer-1',
      companyName: 'Northstar Pumps',
      domain: 'northstar.example',
      providerCompanyId: 'buyer-1',
      country: 'US',
      extraFacts: [
        { key: 'employeeCount', state: 'UNKNOWN', explanation: 'No evidence-backed headcount observation.' },
        { key: 'lastTradeActivity', state: 'OBSERVED', value: '2026-06', explanation: 'Most recent observed import shipment month.' },
      ],
    })
    const result = discoverLieyingBuyers({ context: CONTEXT, strategy: makeStrategy(world.raw.id), responses: [searchResponse(world, 'response-1')], budget: BUDGET })
    expect(result.status).toBe('completed')
    const candidate = result.artifact!.candidates[0]!
    const facts = (candidate as unknown as { facts?: ReadonlyArray<{ key: string; state: string; value: unknown; evidenceIds: readonly string[] }> }).facts
    expect(facts, 'candidate-set entries must preserve evidence-backed source facts').toBeDefined()
    const byKey = new Map(facts!.map((fact) => [fact.key, fact]))
    expect(byKey.get('country')).toMatchObject({ state: 'OBSERVED', value: 'US', evidenceIds: [world.raw.id] })
    expect(byKey.get('lastTradeActivity')).toMatchObject({ state: 'OBSERVED', value: '2026-06', evidenceIds: [world.raw.id] })
    expect(byKey.get('companyName')).toMatchObject({ state: 'OBSERVED', value: 'Northstar Pumps', evidenceIds: [world.raw.id] })
    expect(byKey.has('employeeCount'), 'UNKNOWN facts without evidence must not be projected as values').toBe(false)
  })

  it('keeps similar company names separate and is invariant to response input order', () => {
    const first = makeCandidateWorld({ recordId: 'buyer-1', companyName: 'Northstar Pumps', domain: 'northstar.example', providerCompanyId: 'buyer-1', country: 'US' })
    const second = makeCandidateWorld({ recordId: 'buyer-2', companyName: 'Northstar Pump', domain: 'northstar-pump.example', providerCompanyId: 'buyer-2', country: 'US' })
    const strategy = makeStrategy(first.raw.id)
    const forward = discoverLieyingBuyers({ context: CONTEXT, strategy, responses: [searchResponse(first, 'response-1'), searchResponse(second, 'response-2')], budget: BUDGET })
    const reversed = discoverLieyingBuyers({ context: CONTEXT, strategy, responses: [searchResponse(second, 'response-2'), searchResponse(first, 'response-1')], budget: BUDGET })
    expect(forward.status).toBe('completed')
    expect(forward.artifact!.candidates).toHaveLength(2)
    expect(forward.artifact!.deduplicationGroups, 'similar names/domains without an explicit shared key must not merge').toEqual([])
    expect(reversed.artifact!.fingerprint).toBe(forward.artifact!.fingerprint)
  })

  it('closes the completed candidate set over the strategy wrapper evidence', () => {
    const world = makeCandidateWorld({ recordId: 'buyer-1', companyName: 'Northstar Pumps', domain: 'northstar.example', providerCompanyId: 'buyer-1' })
    const strategyEvidenceId = 'raw-discovery:strategy-evidence-1'
    const result = discoverLieyingBuyers({ context: CONTEXT, strategy: makeStrategy(strategyEvidenceId), responses: [searchResponse(world, 'response-1')], budget: BUDGET })
    expect(result.status).toBe('completed')
    expect(result.artifact!.evidenceIds).toContain(world.raw.id)
    expect(result.artifact!.evidenceIds, 'strategy wrapper evidence must be projected into the candidate-set closure').toContain(strategyEvidenceId)
  })
})

describe('Lieying enrich core completion boundary', () => {
  it('never completes on zero reachability: a contact without channels cannot hand off', () => {
    const evidenceRef = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const response = contactResponse({ contacts: [currentContact(evidenceRef.id, [])], evidenceRef })
    const result = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef] }))
    expect(result.status, 'zero-channel contact must not complete').toBe('needs_review')
    expect(result.artifact).toBeUndefined()
    expect(result.reasonCode).toBe('no_bounded_reachability')
  })

  it('never completes when every channel state is UNKNOWN', () => {
    const evidenceRef = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const channels = [{ type: 'email', state: 'UNKNOWN', verified: false, evidenceIds: [] }]
    const response = contactResponse({ contacts: [currentContact(evidenceRef.id, channels)], evidenceRef })
    const result = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef] }))
    expect(result.status).toBe('needs_review')
    expect(result.reasonCode).toBe('no_bounded_reachability')
  })

  it('stops on an expired normalized contact response', () => {
    const evidenceRef = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const response = contactResponse({ contacts: [currentContact(evidenceRef.id)], evidenceRef, capturedAt: '2026-08-12T00:00:00.000Z', expiresAt: '2026-08-13T00:00:00.000Z' })
    const result = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef] }))
    expect(result.status).toBe('stopped')
    expect(result.artifact).toBeUndefined()
    expect(result.reasonCode).toBe('stale_response')
  })

  it('routes a partially stale verified identity to review instead of completing', () => {
    const fresh = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const stale = contactEvidenceRef('raw-discovery:verified-evidence-stale', '2026-08-01T00:00:00.000Z')
    const response = contactResponse({ contacts: [currentContact(fresh.id)], evidenceRef: fresh })
    const result = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [fresh, stale], verifiedEvidenceIds: [fresh.id, stale.id] }))
    expect(result.status, 'partially stale verified identity cannot complete').toBe('needs_review')
    expect(result.reasonCode).toBe('verified_identity_partially_stale')
  })

  it('stops when every verified identity evidence ref is stale', () => {
    const fresh = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const stale = contactEvidenceRef('raw-discovery:verified-evidence-stale', '2026-08-01T00:00:00.000Z')
    const response = contactResponse({ contacts: [currentContact(fresh.id)], evidenceRef: fresh })
    const result = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [fresh, stale], verifiedEvidenceIds: [stale.id] }))
    expect(result.status).toBe('stopped')
    expect(result.reasonCode).toBe('verified_company_identity_stale')
  })

  it('a CURRENT channel needs its own current, unexpired evidence — not just any current contact evidence', () => {
    const contactLevelFresh = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const channelExpired = contactEvidenceRef('raw-discovery:channel-evidence-expired', '2026-08-01T00:00:00.000Z')
    const contact = {
      contactId: 'contact-1',
      providerContactId: 'provider-contact-1',
      displayName: 'Riley Chen',
      title: 'Procurement Director',
      role: 'purchasing' as const,
      employerState: 'CURRENT' as const,
      employerCompanyId: 'company-1',
      employerDomain: 'buyer.example',
      channels: [{ type: 'email', addressFingerprint: 'f'.repeat(64), state: 'CURRENT', verified: true, evidenceIds: [channelExpired.id] }],
      evidenceIds: [channelExpired.id, contactLevelFresh.id],
      warnings: [],
    }
    const response = contactResponse({ contacts: [contact], evidenceRef: contactLevelFresh, extraEvidenceRefs: [channelExpired] })
    const result = enrichLieyingBuyerContacts(enrichInput({
      response,
      evidenceRefs: [contactLevelFresh, channelExpired],
      verifiedEvidenceIds: [contactLevelFresh.id],
    }))
    expect(result.status, 'a CURRENT channel backed only by expired evidence must not satisfy bounded reachability').toBe('needs_review')
    expect(result.reasonCode).toBe('no_bounded_reachability')
  })
})

describe('Lieying enrich core suppression and trusted lineage', () => {
  it('treats UNKNOWN suppression as never clear and keeps it in the completed result', () => {
    const evidenceRef = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const response = contactResponse({ contacts: [currentContact(evidenceRef.id)], evidenceRef })
    const explicit = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef], suppression: { state: 'UNKNOWN', evidenceIds: [] } }))
    expect(explicit.status).toBe('completed')
    expect((explicit.artifact as unknown as { suppression?: { state: string } })!.suppression, 'UNKNOWN suppression must remain in the artifact').toMatchObject({ state: 'UNKNOWN', evidenceIds: [] })
    const missing = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef] }))
    expect(missing.status).toBe('completed')
    expect((missing.artifact as unknown as { suppression?: { state: string } })!.suppression, 'missing suppression is UNKNOWN, never clear').toMatchObject({ state: 'UNKNOWN', evidenceIds: [] })
  })

  it('stops on CURRENT suppression and reviews STALE suppression', () => {
    const evidenceRef = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const suppressionRef = contactEvidenceRef('raw-discovery:suppression-evidence-1')
    const response = contactResponse({ contacts: [currentContact(evidenceRef.id)], evidenceRef })
    const current = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef, suppressionRef], suppression: { state: 'CURRENT', evidenceIds: [suppressionRef.id] } }))
    expect(current.status).toBe('stopped')
    expect(current.reasonCode).toBe('suppression_active')
    expect((current as unknown as { suppression?: { state: string } }).suppression, 'stopped suppression must remain in the result').toMatchObject({ state: 'CURRENT' })
    const stale = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef, suppressionRef], suppression: { state: 'STALE', evidenceIds: [suppressionRef.id] } }))
    expect(stale.status).toBe('needs_review')
    expect((stale as unknown as { suppression?: { state: string } }).suppression).toMatchObject({ state: 'STALE' })
  })

  it('projects the trusted lineage provider identity set and canonical domain into the artifact', () => {
    const evidenceRef = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const response = contactResponse({ contacts: [currentContact(evidenceRef.id)], evidenceRef })
    const result = enrichLieyingBuyerContacts(enrichInput({ response, evidenceRefs: [evidenceRef] }))
    expect(result.status).toBe('completed')
    const artifact = result.artifact as unknown as { providerIdentityKeys?: readonly string[]; companyDomain?: string }
    expect(artifact.providerIdentityKeys, 'provider identity set must come from the trusted lineage').toEqual(['contact-index:company-1'])
    expect(artifact.companyDomain).toBe('buyer.example')
  })

  it('closes the completed artifact over verified-company and candidate-lineage evidence, not just response evidence', () => {
    const responseEvidence = contactEvidenceRef('raw-discovery:contact-evidence-1')
    const verifiedOnlyEvidence = contactEvidenceRef('raw-discovery:verified-only-evidence')
    const lineageOnlyEvidence = contactEvidenceRef('raw-discovery:lineage-only-evidence')
    const response = contactResponse({ contacts: [currentContact(responseEvidence.id)], evidenceRef: responseEvidence })
    const result = enrichLieyingBuyerContacts({
      context: CONTEXT,
      verifiedCompanyArtifact: {
        artifactId: 'verified-company-1',
        fingerprint: 'c'.repeat(64),
        resolvedCompanyId: 'company-1',
        evidenceIds: [verifiedOnlyEvidence.id],
        lineageEvidenceIds: [lineageOnlyEvidence.id],
        canonicalDomain: 'buyer.example',
        providerIdentityKeys: ['contact-index:company-1'],
      } as unknown as LieyingEnrichCoreInput['verifiedCompanyArtifact'],
      response,
      evidenceRefs: [responseEvidence, verifiedOnlyEvidence, lineageOnlyEvidence],
    })
    expect(result.status, JSON.stringify(result)).toBe('completed')
    expect(result.artifact!.evidenceIds, 'must close over verified-company evidence').toContain(verifiedOnlyEvidence.id)
    expect(result.artifact!.evidenceIds, 'must close over candidate-lineage evidence').toContain(lineageOnlyEvidence.id)
  })
})
