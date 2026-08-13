import { describe, expect, it } from 'vitest'

import {
  canonicalCandidateCompanySchema,
  candidateCompanyFactSchema,
  candidateCompanyProviderIdentitySchema,
  discoveryRunDefinitionSchema,
  rawDiscoveryEvidenceSchema,
} from '../index.js'

const HASH = 'a'.repeat(64)
const RAW_EVIDENCE_ID = `raw-discovery:${HASH}`
const SECOND_RAW_EVIDENCE_ID = `raw-discovery:${'b'.repeat(64)}`
const RUN_ID = `discovery-run:${HASH}`
const reference = (rawEvidenceId: string, tenantId = 'tenant-a') => ({ tenantId, rawEvidenceId })

const candidate = {
  schemaVersion: 'candidate-company/v1',
  id: `candidate-company:${HASH}`,
  fingerprint: HASH,
  tenantId: 'tenant-a',
  discoveryRunId: RUN_ID,
  discoveredAt: '2026-08-10T00:00:00.000Z',
  providerIdentities: [{
    tenantId: 'tenant-a',
    providerId: 'provider-a',
    state: 'OBSERVED',
    confidence: 1,
    providerCompanyId: 'company-a',
    providerListingId: 'listing-a',
    providerTradeBuyerId: 'buyer-a',
    evidenceRefs: [reference(RAW_EVIDENCE_ID)],
    provenance: { evidenceRefs: [reference(RAW_EVIDENCE_ID)] },
  }],
  facts: [{
    key: 'isManufacturer',
    state: 'OBSERVED',
    value: false,
    evidenceRefs: [reference(RAW_EVIDENCE_ID)],
    explanation: 'The provider classifies the company as a distributor.',
  }],
  conflicts: [],
  provenance: {
    tenantId: 'tenant-a',
    discoveryRunId: RUN_ID,
    evidenceRefs: [reference(RAW_EVIDENCE_ID)],
  },
  warnings: [],
}

describe('canonical candidate company contracts', () => {
  it('allows an optional opaque resolved-company pointer without requiring one', () => {
    expect(canonicalCandidateCompanySchema.safeParse(candidate).success).toBe(true)

    const resolved = canonicalCandidateCompanySchema.parse({
      ...candidate,
      resolvedCompanyId: 'tenant-a-company-pointer-opaque-123',
    })

    expect(resolved.resolvedCompanyId).toBe('tenant-a-company-pointer-opaque-123')
  })

  it('preserves observed false separately from UNKNOWN', () => {
    const unknown = candidateCompanyFactSchema.parse({
      key: 'isManufacturer',
      state: 'UNKNOWN',
      evidenceRefs: [],
      explanation: 'The provider did not report a company type.',
    })
    const observedFalse = candidateCompanyFactSchema.parse(candidate.facts[0])

    expect(unknown.value).toBeUndefined()
    expect(observedFalse.value).toBe(false)
    expect(unknown.state).toBe('UNKNOWN')
  })

  it('rejects observed facts without evidence and UNKNOWN facts carrying false', () => {
    expect(candidateCompanyFactSchema.safeParse({
      ...candidate.facts[0],
      evidenceRefs: [],
    }).success).toBe(false)
    expect(candidateCompanyFactSchema.safeParse({
      ...candidate.facts[0],
      state: 'UNKNOWN',
      value: false,
      evidenceRefs: [],
    }).success).toBe(false)
  })

  it('rejects inferred facts without derivation and contradictions without distinct references', () => {
    expect(candidateCompanyFactSchema.safeParse({
      ...candidate.facts[0], state: 'INFERRED', derivation: undefined,
    }).success).toBe(false)
    expect(candidateCompanyFactSchema.safeParse({
      ...candidate.facts[0], state: 'CONTRADICTED', value: undefined,
      contradiction: {
        evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(RAW_EVIDENCE_ID)],
        reason: 'Duplicate citations do not establish a conflict.',
      },
    }).success).toBe(false)
  })

  it('rejects raw provider payload fields on canonical candidates', () => {
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      rawPayload: { providerOnly: 'must stay in raw discovery evidence' },
    }).success).toBe(false)
  })

  it('requires tenant-scoped, complete, canonically ordered provenance', () => {
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      facts: [{
        ...candidate.facts[0],
        evidenceRefs: [reference(SECOND_RAW_EVIDENCE_ID), reference(RAW_EVIDENCE_ID)],
      }],
      provenance: {
        tenantId: 'tenant-a', discoveryRunId: RUN_ID,
        evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(SECOND_RAW_EVIDENCE_ID)],
      },
    }).success).toBe(false)
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      facts: [{ ...candidate.facts[0], evidenceRefs: [reference(RAW_EVIDENCE_ID, 'tenant-b')] }],
    }).success).toBe(false)
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      provenance: { ...candidate.provenance, evidenceRefs: [] },
    }).success).toBe(false)
  })

  it('requires evidence-backed provider identity provenance', () => {
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      providerIdentities: [{
        ...candidate.providerIdentities[0], evidenceRefs: [], provenance: { evidenceRefs: [] },
      }],
    }).success).toBe(false)
  })

  it('rejects a provider identity whose cited evidence is absent from identity provenance', () => {
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      providerIdentities: [{
        ...candidate.providerIdentities[0],
        evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(SECOND_RAW_EVIDENCE_ID)],
        provenance: { evidenceRefs: [reference(RAW_EVIDENCE_ID)] },
      }],
      provenance: {
        ...candidate.provenance,
        evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(SECOND_RAW_EVIDENCE_ID)],
      },
    }).success).toBe(false)
  })

  it('retains stale fact metadata without treating it as an observed current fact', () => {
    const stale = candidateCompanyFactSchema.parse({
      ...candidate.facts[0],
      state: 'STALE',
      value: 'former distributor',
      explanation: 'The only classification evidence predates the discovery run.',
    })

    expect(stale).toMatchObject({
      state: 'STALE',
      value: 'former distributor',
      evidenceRefs: [reference(RAW_EVIDENCE_ID)],
    })
  })

  it('requires versioned tenant-bound provider request identities', () => {
    expect(discoveryRunDefinitionSchema.safeParse({
      schemaVersion: 'buyer-discovery/run-v1', id: RUN_ID, fingerprint: HASH, tenantId: 'tenant-a',
      productQualificationProfileVersion: '2.1.0', productQualificationProfileFingerprint: HASH,
      searchStrategyVersion: 'discovery-v1', searchStrategyFingerprint: HASH,
      startedAt: '2026-08-10T00:00:00.000Z', warnings: [],
      providerRequests: [{
        tenantId: 'tenant-b', providerId: 'provider-a', providerRequestId: 'request-a', requestFingerprint: HASH,
        requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [reference(RAW_EVIDENCE_ID, 'tenant-b')],
      }],
    }).success).toBe(false)
  })

  it('requires nested raw evidence descriptors to identify the same raw record', () => {
    expect(rawDiscoveryEvidenceSchema.safeParse({
      schemaVersion: 'discovery-evidence/raw-v1', id: RAW_EVIDENCE_ID, tenantId: 'tenant-a',
      providerId: 'provider-a', providerRecordId: 'record-a', payload: { source: 'provider' }, payloadSha256: HASH,
      retrievedAt: '2026-08-10T00:00:00.000Z',
      evidence: {
        id: SECOND_RAW_EVIDENCE_ID, tenantId: 'tenant-a', referenceKind: 'canonical', sourceType: 'public_business',
        sourceId: 'provider-a', claim: 'Provider record.', capturedAt: '2026-08-10T00:00:00.000Z', confidence: 1,
      },
    }).success).toBe(false)
  })

  it('requires replay fingerprints on discovery runs and candidates', () => {
    const { fingerprint: candidateFingerprint, ...candidateWithoutFingerprint } = candidate
    expect(candidateFingerprint).toBe(HASH)
    expect(canonicalCandidateCompanySchema.safeParse(candidateWithoutFingerprint).success).toBe(false)
    expect(discoveryRunDefinitionSchema.safeParse({
      schemaVersion: 'buyer-discovery/run-v1', id: RUN_ID, tenantId: 'tenant-a',
      productQualificationProfileVersion: '2.1.0', productQualificationProfileFingerprint: HASH,
      searchStrategyVersion: 'discovery-v1', searchStrategyFingerprint: HASH,
      startedAt: '2026-08-10T00:00:00.000Z', warnings: [],
      providerRequests: [{
        tenantId: 'tenant-a', providerId: 'provider-a', providerRequestId: 'request-a', requestFingerprint: HASH,
        requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [reference(RAW_EVIDENCE_ID)],
      }],
    }).success).toBe(false)
  })

  it('rejects direct foreign-tenant provenance references and non-canonical output collections', () => {
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      provenance: {
        ...candidate.provenance,
        evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(SECOND_RAW_EVIDENCE_ID, 'tenant-b')],
      },
    }).success).toBe(false)
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      conflicts: [
        { field: 'name', severity: 'low', resolution: 'visible', evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(SECOND_RAW_EVIDENCE_ID)], explanation: 'Two names.' },
        { field: 'name', severity: 'low', resolution: 'visible', evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(SECOND_RAW_EVIDENCE_ID)], explanation: 'Repeated conflict.' },
      ],
    }).success).toBe(false)
  })

  it('requires deterministic provider identity state metadata', () => {
    expect(candidateCompanyProviderIdentitySchema.safeParse({
      ...candidate.providerIdentities[0], state: 'INFERRED', derivation: undefined,
    }).success).toBe(false)
    expect(candidateCompanyProviderIdentitySchema.safeParse({
      ...candidate.providerIdentities[0], state: 'CONTRADICTED',
      contradiction: { evidenceRefs: [reference(RAW_EVIDENCE_ID), reference(RAW_EVIDENCE_ID)], reason: 'Not distinct.' },
    }).success).toBe(false)
    expect(candidateCompanyProviderIdentitySchema.safeParse({
      ...candidate.providerIdentities[0], state: 'STALE', confidence: undefined,
    }).success).toBe(false)
  })

  it('rejects reordered or duplicated top-level output collections', () => {
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      providerIdentities: [candidate.providerIdentities[0], candidate.providerIdentities[0]],
    }).success).toBe(false)
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      warnings: ['zeta', 'alpha'],
    }).success).toBe(false)
    expect(discoveryRunDefinitionSchema.safeParse({
      schemaVersion: 'buyer-discovery/run-v1', id: RUN_ID, fingerprint: HASH, tenantId: 'tenant-a',
      productQualificationProfileVersion: '2.1.0', productQualificationProfileFingerprint: HASH,
      searchStrategyVersion: 'discovery-v1', searchStrategyFingerprint: HASH,
      startedAt: '2026-08-10T00:00:00.000Z', warnings: ['zeta', 'alpha'],
      providerRequests: [{
        tenantId: 'tenant-a', providerId: 'provider-b', providerRequestId: 'request-b', requestFingerprint: HASH,
        requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [reference(RAW_EVIDENCE_ID)],
      }, {
        tenantId: 'tenant-a', providerId: 'provider-a', providerRequestId: 'request-a', requestFingerprint: HASH,
        requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [reference(SECOND_RAW_EVIDENCE_ID)],
      }],
    }).success).toBe(false)
  })

  it('rejects reordered and duplicate top-level facts', () => {
    const websiteFact = {
      key: 'website',
      state: 'OBSERVED' as const,
      value: 'https://example.com',
      evidenceRefs: [reference(RAW_EVIDENCE_ID)],
      explanation: 'The provider record includes the company website.',
    }

    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      facts: [websiteFact, candidate.facts[0]],
    }).success).toBe(false)
    expect(canonicalCandidateCompanySchema.safeParse({
      ...candidate,
      facts: [candidate.facts[0], candidate.facts[0]],
    }).success).toBe(false)
  })

  it('orders provider requests by collision-safe canonical tuples', () => {
    const run = {
      schemaVersion: 'buyer-discovery/run-v1', id: RUN_ID, fingerprint: HASH, tenantId: 'tenant-a',
      productQualificationProfileVersion: '2.1.0', productQualificationProfileFingerprint: HASH,
      searchStrategyVersion: 'discovery-v1', searchStrategyFingerprint: HASH,
      startedAt: '2026-08-10T00:00:00.000Z', warnings: [],
      providerRequests: [{
        tenantId: 'tenant-a', providerId: 'a', providerRequestId: 'b:c', requestFingerprint: HASH,
        requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [reference(RAW_EVIDENCE_ID)],
      }, {
        tenantId: 'tenant-a', providerId: 'a:b', providerRequestId: 'c', requestFingerprint: HASH,
        requestedAt: '2026-08-10T00:00:00.000Z', rawEvidenceRefs: [reference(SECOND_RAW_EVIDENCE_ID)],
      }],
    }

    expect(discoveryRunDefinitionSchema.safeParse(run).success).toBe(true)
    expect(discoveryRunDefinitionSchema.safeParse({
      ...run,
      providerRequests: [...run.providerRequests].reverse(),
    }).success).toBe(false)
  })
})
