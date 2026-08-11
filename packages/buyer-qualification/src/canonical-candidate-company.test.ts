import { describe, expect, it } from 'vitest'

import {
  CanonicalCandidateCompanyError,
  createCanonicalCandidateCompany,
  createDiscoveryRunDefinition,
  createRawDiscoveryEvidence,
  type CanonicalCandidateCompanyDraft,
} from './canonical-candidate-company.js'

const RETRIEVED_AT = '2026-08-10T08:00:00.000Z'
const DISCOVERED_AT = '2026-08-10T09:00:00.000Z'
const FINGERPRINT = 'a'.repeat(64)

describe('canonical candidate company builders', () => {
  it('canonicalizes raw payload objects while retaining opaque array order', () => {
    const first = createRawDiscoveryEvidence({
      ...rawEvidenceInput('provider-record-1'),
      payload: { z: 1, nested: { b: 2, a: 1 }, records: [{ b: 2, a: 1 }, { a: 3 }] },
    })
    const second = createRawDiscoveryEvidence({
      ...rawEvidenceInput('provider-record-1'),
      payload: { records: [{ a: 1, b: 2 }, { a: 3 }], nested: { a: 1, b: 2 }, z: 1 },
    })

    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    expect(first.payload.records).toEqual([{ a: 1, b: 2 }, { a: 3 }])
    expect(first.evidence.critical).toBe(false)
    expect(first.id).toMatch(/^raw-discovery:[a-f0-9]{64}$/)
    expect(first.evidence.id).toBe(first.id)
  })

  it('preserves opaque raw array order and gives reordered arrays distinct evidence identities', () => {
    const firstPayload = {
      providerOnly: { untouched: true, nested: { b: 2, a: 1 } },
      records: [{ id: 'second' }, { id: 'first' }],
    }
    const equivalentObjectOrder = {
      records: [{ id: 'second' }, { id: 'first' }],
      providerOnly: { nested: { a: 1, b: 2 }, untouched: true },
    }
    const reorderedArray = {
      providerOnly: { nested: { a: 1, b: 2 }, untouched: true },
      records: [{ id: 'first' }, { id: 'second' }],
    }
    const snapshot = structuredClone(firstPayload)

    const first = createRawDiscoveryEvidence({
      ...rawEvidenceInput('provider-record-1'),
      payload: firstPayload,
    })
    const sameObjectDifferentKeyOrder = createRawDiscoveryEvidence({
      ...rawEvidenceInput('provider-record-1'),
      payload: equivalentObjectOrder,
    })
    const changedArrayOrder = createRawDiscoveryEvidence({
      ...rawEvidenceInput('provider-record-1'),
      payload: reorderedArray,
    })

    expect(first.payload).toEqual(snapshot)
    expect(firstPayload).toEqual(snapshot)
    expect((first.payload as { records: unknown[] }).records).toEqual([{ id: 'second' }, { id: 'first' }])
    expect(sameObjectDifferentKeyOrder.id).toBe(first.id)
    expect(sameObjectDifferentKeyOrder.payloadSha256).toBe(first.payloadSha256)
    expect(changedArrayOrder.id).not.toBe(first.id)
    expect(changedArrayOrder.payloadSha256).not.toBe(first.payloadSha256)
  })

  it('preserves an optional opaque tenant-scoped resolved-company pointer without resolving or merging it', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({
      draft: runDraft([evidenceOne.id, evidenceTwo.id]),
      evidence: [evidenceOne, evidenceTwo],
    })
    const draft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    draft.resolvedCompanyId = 'tenant-a-company-pointer-opaque-123'

    const resolved = createCanonicalCandidateCompany({
      discoveryRun: run,
      draft,
      evidence: [evidenceOne, evidenceTwo],
    })
    const unresolved = createCanonicalCandidateCompany({
      discoveryRun: run,
      draft: candidateDraft(run.id, evidenceOne.id, evidenceTwo.id),
      evidence: [evidenceOne, evidenceTwo],
    })

    expect(resolved.resolvedCompanyId).toBe('tenant-a-company-pointer-opaque-123')
    expect(unresolved.resolvedCompanyId).toBeUndefined()
    expect(resolved.providerIdentities).toEqual(unresolved.providerIdentities)
  })

  it('rejects a raw evidence descriptor from another tenant', () => {
    const input = rawEvidenceInput('provider-record-1')
    input.evidence.tenantId = 'tenant-b'

    expect(() => createRawDiscoveryEvidence(input)).toThrow(CanonicalCandidateCompanyError)
  })

  it('makes discovery runs byte-identical when provider requests, descriptors, and warnings are reordered', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const first = createDiscoveryRunDefinition({
      draft: runDraft([evidenceTwo.id, evidenceOne.id]),
      evidence: [evidenceTwo, evidenceOne],
    })
    const second = createDiscoveryRunDefinition({
      draft: {
        ...runDraft([evidenceOne.id, evidenceTwo.id]),
        providerRequests: [...runDraft([evidenceOne.id, evidenceTwo.id]).providerRequests].reverse(),
        warnings: ['  later warning  ', 'first warning', 'first warning'],
      },
      evidence: [evidenceOne, evidenceTwo],
    })

    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    expect(first.id).toMatch(/^discovery-run:[a-f0-9]{64}$/)
    expect(first.providerRequests.map((request) => request.providerId)).toEqual(['provider-a', 'provider-b'])
    expect(first.warnings).toEqual(['first warning', 'later warning'])
  })

  it('keeps discovery-run identity stable when request and request-evidence input ordering changes', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const firstDraft = runDraft([evidenceOne.id, evidenceTwo.id])
    firstDraft.providerRequests[0]!.rawEvidenceRefs = [{ tenantId: 'tenant-a', rawEvidenceId: evidenceTwo.id }]
    firstDraft.providerRequests[1]!.rawEvidenceRefs = [{ tenantId: 'tenant-a', rawEvidenceId: evidenceOne.id }]
    const reorderedDraft = structuredClone(firstDraft)
    reorderedDraft.providerRequests.reverse()

    const first = createDiscoveryRunDefinition({ draft: firstDraft, evidence: [evidenceOne, evidenceTwo] })
    const reordered = createDiscoveryRunDefinition({ draft: reorderedDraft, evidence: [evidenceTwo, evidenceOne] })

    expect(reordered).toEqual(first)
  })

  it('rejects a contract-shaped raw record whose payload hash no longer matches its payload', () => {
    const evidence = rawEvidence('provider-record-1')
    const tampered = { ...evidence, payload: { providerRecordId: 'tampered', records: ['first', 'second'] } }

    expect(() => createDiscoveryRunDefinition({ draft: runDraft([evidence.id]), evidence: [tampered] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects consumed raw evidence whose nested descriptor ID was tampered', () => {
    const evidence = rawEvidence('provider-record-1')
    const tampered = structuredClone(evidence)
    tampered.evidence.id = 'raw-discovery:' + 'f'.repeat(64)

    expect(() => createDiscoveryRunDefinition({ draft: runDraft([evidence.id]), evidence: [tampered] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects consumed raw evidence whose nested descriptor tenant was tampered', () => {
    const evidence = rawEvidence('provider-record-1')
    const tampered = structuredClone(evidence)
    tampered.evidence.tenantId = 'tenant-b'

    expect(() => createDiscoveryRunDefinition({ draft: runDraft([evidence.id]), evidence: [tampered] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects a provider request that is owned by another tenant', () => {
    const evidence = rawEvidence('provider-record-1')
    const draft = runDraft([evidence.id])
    draft.providerRequests[0]!.tenantId = 'tenant-b'

    expect(() => createDiscoveryRunDefinition({ draft, evidence: [evidence] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('uses tuple keys when provider-request fields contain the old delimiter', () => {
    const evidence = rawEvidence('provider-record-1')
    const firstDraft = runDraft([evidence.id])
    firstDraft.providerRequests = [
      {
        tenantId: 'tenant-a', providerId: 'provider-a\u0000part', providerRequestId: 'request', requestFingerprint: 'c'.repeat(64), requestedAt: DISCOVERED_AT,
        rawEvidenceRefs: [{ tenantId: 'tenant-a', rawEvidenceId: evidence.id }],
      },
      {
        tenantId: 'tenant-a', providerId: 'provider-a', providerRequestId: 'part\u0000request', requestFingerprint: 'd'.repeat(64), requestedAt: DISCOVERED_AT,
        rawEvidenceRefs: [{ tenantId: 'tenant-a', rawEvidenceId: evidence.id }],
      },
    ]
    const secondDraft = structuredClone(firstDraft)
    secondDraft.providerRequests.reverse()

    const first = createDiscoveryRunDefinition({ draft: firstDraft, evidence: [evidence] })
    const second = createDiscoveryRunDefinition({ draft: secondDraft, evidence: [evidence] })

    expect(second.fingerprint).toBe(first.fingerprint)
    expect(second.providerRequests).toEqual(first.providerRequests)
  })

  it('makes candidates byte-identical when identities, facts, conflicts, evidence descriptors, and warnings are reordered', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({
      draft: runDraft([evidenceOne.id, evidenceTwo.id]),
      evidence: [evidenceOne, evidenceTwo],
    })
    const firstDraft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    const secondDraft = structuredClone(firstDraft)
    secondDraft.providerIdentities.reverse()
    secondDraft.facts.reverse()
    secondDraft.conflicts.reverse()
    secondDraft.provenance.evidenceRefs.reverse()
    secondDraft.warnings.reverse()
    secondDraft.providerIdentities.forEach((identity) => {
      identity.evidenceRefs.reverse()
      identity.provenance.evidenceRefs.reverse()
      identity.derivation?.inputEvidenceRefs.reverse()
      identity.contradiction?.evidenceRefs.reverse()
    })
    secondDraft.facts.forEach((fact) => {
      fact.evidenceRefs.reverse()
      fact.derivation?.inputEvidenceRefs.reverse()
      fact.contradiction?.evidenceRefs.reverse()
    })
    secondDraft.conflicts.forEach((conflict) => conflict.evidenceRefs.reverse())

    const first = createCanonicalCandidateCompany({ discoveryRun: run, draft: firstDraft, evidence: [evidenceOne, evidenceTwo] })
    const second = createCanonicalCandidateCompany({ discoveryRun: run, draft: secondDraft, evidence: [evidenceTwo, evidenceOne] })

    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    expect(first.id).toMatch(/^candidate-company:[a-f0-9]{64}$/)
    expect(first.facts.find((fact) => fact.key === 'isManufacturer')?.value).toBe(false)
    expect(first.providerIdentities.map((identity) => identity.providerId)).toEqual(['provider-a', 'provider-b'])
    expect(first.facts.map((fact) => fact.key)).toEqual(['isManufacturer', 'revenueBand'])
    expect(first.conflicts.map((conflict) => conflict.field)).toEqual(['employeeCount', 'revenueBand'])
  })

  it('rejects unresolved and cross-tenant evidence before creating a candidate', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = createRawDiscoveryEvidence(rawEvidenceInput('provider-record-2', 'tenant-b'))
    const run = createDiscoveryRunDefinition({ draft: runDraft([evidenceOne.id]), evidence: [evidenceOne] })
    const unresolved = candidateDraft(run.id, evidenceOne.id, 'raw-discovery:' + 'b'.repeat(64))

    expect(() => createCanonicalCandidateCompany({ discoveryRun: run, draft: unresolved, evidence: [evidenceOne] }))
      .toThrow(CanonicalCandidateCompanyError)

    const crossTenant = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    expect(() => createCanonicalCandidateCompany({ discoveryRun: run, draft: crossTenant, evidence: [evidenceOne, evidenceTwo] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects a candidate provider identity that is owned by another tenant', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({ draft: runDraft([evidenceOne.id, evidenceTwo.id]), evidence: [evidenceOne, evidenceTwo] })
    const draft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    draft.providerIdentities[0]!.tenantId = 'tenant-b'

    expect(() => createCanonicalCandidateCompany({ discoveryRun: run, draft, evidence: [evidenceOne, evidenceTwo] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects a provider identity that cites evidence outside its own provenance', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({ draft: runDraft([evidenceOne.id, evidenceTwo.id]), evidence: [evidenceOne, evidenceTwo] })
    const draft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    draft.providerIdentities[0]!.provenance.evidenceRefs = [{ tenantId: 'tenant-a', rawEvidenceId: evidenceOne.id }]

    expect(() => createCanonicalCandidateCompany({ discoveryRun: run, draft, evidence: [evidenceOne, evidenceTwo] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects same-tenant raw evidence that was not cited by the supplied discovery run', () => {
    const runEvidence = rawEvidence('provider-record-1')
    const unrelatedEvidence = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({ draft: runDraft([runEvidence.id]), evidence: [runEvidence] })
    const draft = candidateDraft(run.id, runEvidence.id, unrelatedEvidence.id)

    expect(() => createCanonicalCandidateCompany({ discoveryRun: run, draft, evidence: [runEvidence, unrelatedEvidence] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects a supplied discovery run whose provider requests were tampered without a matching fingerprint', () => {
    const runEvidence = rawEvidence('provider-record-1')
    const unrelatedEvidence = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({ draft: runDraft([runEvidence.id]), evidence: [runEvidence] })
    const tamperedRun = structuredClone(run)
    tamperedRun.providerRequests.forEach((request) => {
      request.rawEvidenceRefs.push({ tenantId: 'tenant-a', rawEvidenceId: unrelatedEvidence.id })
      request.rawEvidenceRefs.sort((left, right) => JSON.stringify([left.tenantId, left.rawEvidenceId]) < JSON.stringify([right.tenantId, right.rawEvidenceId]) ? -1 : 1)
    })
    const draft = candidateDraft(run.id, runEvidence.id, unrelatedEvidence.id)

    expect(() => createCanonicalCandidateCompany({ discoveryRun: tamperedRun, draft, evidence: [runEvidence, unrelatedEvidence] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('rejects inferred facts without deterministic derivation metadata', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({ draft: runDraft([evidenceOne.id, evidenceTwo.id]), evidence: [evidenceOne, evidenceTwo] })
    const draft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    draft.facts.find((fact) => fact.key === 'revenueBand')!.derivation = undefined

    expect(() => createCanonicalCandidateCompany({ discoveryRun: run, draft, evidence: [evidenceOne, evidenceTwo] }))
      .toThrow(CanonicalCandidateCompanyError)
  })

  it('preserves a caller-timestamped STALE fact without promoting it to OBSERVED', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({
      draft: runDraft([evidenceOne.id, evidenceTwo.id]),
      evidence: [evidenceOne, evidenceTwo],
    })
    const draft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    const staleFact = draft.facts.find((fact) => fact.key === 'isManufacturer')!
    staleFact.state = 'STALE'
    staleFact.value = 'former manufacturer classification'
    staleFact.explanation = 'Caller-supplied evidence was already stale at discovery time.'

    const candidate = createCanonicalCandidateCompany({
      discoveryRun: run,
      draft,
      evidence: [evidenceOne, evidenceTwo],
    })
    const preserved = candidate.facts.find((fact) => fact.key === 'isManufacturer')!

    expect(candidate.discoveredAt).toBe(DISCOVERED_AT)
    expect(preserved.state).toBe('STALE')
    expect(preserved.state).not.toBe('OBSERVED')
    expect(preserved.value).toBe('former manufacturer classification')
    expect(preserved.evidenceRefs).toEqual([
      { tenantId: 'tenant-a', rawEvidenceId: evidenceOne.id },
      { tenantId: 'tenant-a', rawEvidenceId: evidenceTwo.id },
    ])
  })

  it('changes candidate identity when a material company fact changes', () => {
    const evidenceOne = rawEvidence('provider-record-1')
    const evidenceTwo = rawEvidence('provider-record-2')
    const run = createDiscoveryRunDefinition({ draft: runDraft([evidenceOne.id, evidenceTwo.id]), evidence: [evidenceOne, evidenceTwo] })
    const first = createCanonicalCandidateCompany({
      discoveryRun: run,
      draft: candidateDraft(run.id, evidenceOne.id, evidenceTwo.id),
      evidence: [evidenceOne, evidenceTwo],
    })
    const changedDraft = candidateDraft(run.id, evidenceOne.id, evidenceTwo.id)
    changedDraft.facts.find((fact) => fact.key === 'isManufacturer')!.value = true
    const changed = createCanonicalCandidateCompany({
      discoveryRun: run,
      draft: changedDraft,
      evidence: [evidenceOne, evidenceTwo],
    })

    expect(changed.fingerprint).not.toBe(first.fingerprint)
    expect(changed.id).not.toBe(first.id)
  })
})

function rawEvidence(providerRecordId: string) {
  return createRawDiscoveryEvidence(rawEvidenceInput(providerRecordId))
}

function rawEvidenceInput(providerRecordId: string, tenantId = 'tenant-a') {
  return {
    tenantId,
    providerId: 'provider-a',
    providerRecordId,
    payload: { providerRecordId, records: ['first', 'second'] },
    retrievedAt: RETRIEVED_AT,
    observedAt: '2026-08-09T00:00:00.000Z',
    sourceUri: 'https://provider.example.test/records/' + providerRecordId,
    license: '  provider terms  ',
    evidence: {
      tenantId,
      referenceKind: 'canonical' as const,
      sourceType: 'public_business' as const,
      sourceId: 'provider-a',
      claim: '  Provider discovery record  ',
      capturedAt: RETRIEVED_AT,
      observedAt: '2026-08-09T00:00:00.000Z',
      confidence: 0.9,
      critical: false,
    },
  }
}

function runDraft(rawEvidenceIds: string[]) {
  return {
    tenantId: 'tenant-a',
    productQualificationProfileVersion: ' profile/v1 ',
    productQualificationProfileFingerprint: FINGERPRINT,
    searchStrategyVersion: ' search/v1 ',
    searchStrategyFingerprint: 'b'.repeat(64),
    startedAt: DISCOVERED_AT,
    completedAt: '2026-08-10T10:00:00.000Z',
    providerRequests: [
      {
        tenantId: 'tenant-a', providerId: 'provider-b', providerRequestId: 'request-2', requestFingerprint: 'c'.repeat(64), requestedAt: DISCOVERED_AT,
        rawEvidenceRefs: rawEvidenceIds.map((rawEvidenceId) => ({ tenantId: 'tenant-a', rawEvidenceId })),
      },
      {
        tenantId: 'tenant-a', providerId: 'provider-a', providerRequestId: 'request-1', requestFingerprint: 'd'.repeat(64), requestedAt: DISCOVERED_AT,
        rawEvidenceRefs: rawEvidenceIds.map((rawEvidenceId) => ({ tenantId: 'tenant-a', rawEvidenceId })),
      },
    ],
    warnings: ['first warning', 'later warning'],
  }
}

function candidateDraft(discoveryRunId: string, firstEvidenceId: string, secondEvidenceId: string): CanonicalCandidateCompanyDraft {
  const refs = [
    { tenantId: 'tenant-a', rawEvidenceId: firstEvidenceId },
    { tenantId: 'tenant-a', rawEvidenceId: secondEvidenceId },
  ]
  return {
    tenantId: 'tenant-a',
    discoveryRunId,
    discoveredAt: DISCOVERED_AT,
    providerIdentities: [
      {
        tenantId: 'tenant-a', providerId: 'provider-b', providerCompanyId: 'company-b', state: 'CONTRADICTED', confidence: 0.8,
        evidenceRefs: refs, provenance: { evidenceRefs: refs },
        contradiction: { evidenceRefs: refs, reason: 'Provider records disagree' },
      },
      {
        tenantId: 'tenant-a', providerId: 'provider-a', providerCompanyId: 'company-a', state: 'INFERRED', confidence: 0.8,
        evidenceRefs: refs, provenance: { evidenceRefs: refs },
        derivation: { ruleId: 'provider-match/v1', inputEvidenceRefs: refs },
      },
    ],
    facts: [
      { key: 'revenueBand', state: 'INFERRED', value: 'mid-market', evidenceRefs: refs, explanation: 'Derived from provider data', derivation: { ruleId: 'revenue-band/v1', inputEvidenceRefs: refs } },
      { key: 'isManufacturer', state: 'OBSERVED', value: false, evidenceRefs: refs, explanation: 'Provider explicitly marks company as non-manufacturer' },
    ],
    conflicts: [
      { field: 'revenueBand', severity: 'medium', resolution: 'visible', evidenceRefs: refs, explanation: 'Sources use different bands' },
      { field: 'employeeCount', severity: 'low', resolution: 'needs_enrichment', evidenceRefs: refs, explanation: 'Sources report different employee counts' },
    ],
    provenance: { tenantId: 'tenant-a', discoveryRunId, evidenceRefs: refs },
    warnings: ['beta source', 'alpha source'],
  }
}
