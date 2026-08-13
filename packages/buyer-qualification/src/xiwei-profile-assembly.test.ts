import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  xiweiEvidenceBundleFingerprintInput,
  xiweiProfileDiffSchema,
  xiweiProfileProposalSchema,
  type XiweiArtifactRef,
  type XiweiProfileVersionRef,
} from '@aivoya/contracts'

import {
  assembleXiweiProfile,
  diffXiweiProfiles,
} from './xiwei-profile-assembly.js'
import {
  normalizeXiweiObservations,
  type XiweiProductEvidenceBundleDraft,
  type XiweiSegmentEvidence,
} from './xiwei-product-evidence.js'
import {
  computeProductQualificationProfileSemanticFingerprint,
  createProductQualificationProfile,
  observedProfileFact,
  type ProductQualificationEvidenceDescriptor,
  type ProductQualificationProfile,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'
import { prepareStructuredProductQualificationProfileIngestion } from './structured-profile-ingestion.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222'
const PRODUCT_FILE_ID = '33333333-3333-4333-8333-333333333333'
const PARSE_JOB_ID = '44444444-4444-4444-8444-444444444444'
const KNOWLEDGE_VERSION_ID = '55555555-5555-4555-8555-555555555555'
const AS_OF = '2026-08-13T00:00:00.000Z'

function segment(overrides: Partial<XiweiSegmentEvidence> = {}): XiweiSegmentEvidence {
  return {
    segmentId: 'seg-1',
    evidenceId: 'ke-1',
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    knowledgeVersionId: KNOWLEDGE_VERSION_ID,
    sourceType: 'tenant_document',
    sourceId: 'product-file-1',
    claim: 'The datasheet states the fact.',
    capturedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function bundleWith(
  observations: Record<string, unknown>[],
  segments: XiweiSegmentEvidence[] = [segment()],
): XiweiProductEvidenceBundleDraft {
  return normalizeXiweiObservations({
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    productFileId: PRODUCT_FILE_ID,
    parseJobId: PARSE_JOB_ID,
    bundleVersion: 'bundle/1',
    sourceFileSha256: 'a'.repeat(64),
    capturedAt: '2026-08-02T00:00:00.000Z',
    asOf: AS_OF,
    observations,
    segments,
  })
}

function nameObservation(overrides: Record<string, unknown> = {}) {
  return {
    criterion: 'identity.canonicalName',
    assertionKind: 'VALUE',
    value: 'Aurora 5000',
    reason: 'The datasheet names the product.',
    confidence: 0.9,
    segmentIds: ['seg-1'],
    ...overrides,
  }
}

function cleanBundle(): XiweiProductEvidenceBundleDraft {
  return bundleWith([nameObservation()])
}

function sourceBundle(bundle: XiweiProductEvidenceBundleDraft): XiweiArtifactRef {
  return {
    artifactId: 'artifact-bundle-1',
    artifactType: 'product_evidence_bundle',
    schemaVersion: 'xiwei-product-evidence-bundle/1',
    version: bundle.bundleVersion,
    fingerprint: bundle.fingerprint,
  }
}

function assemble(overrides: Record<string, unknown> = {}) {
  const bundle = (overrides.bundle as XiweiProductEvidenceBundleDraft | undefined) ?? cleanBundle()
  return assembleXiweiProfile({
    bundle,
    targetProfileVersion: 'profile/2',
    effectiveAt: AS_OF,
    reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS',
    sourceBundle: sourceBundle(bundle),
    ...overrides,
  })
}

function predecessorFrom(decision: { draft: ProductQualificationProfileDraft; evidence: ProductQualificationEvidenceDescriptor[] }) {
  const profile = createProductQualificationProfile(decision.draft)
  const semanticFingerprint = computeProductQualificationProfileSemanticFingerprint(decision.draft, decision.evidence)
  const ref: XiweiProfileVersionRef = {
    profileVersionId: '66666666-6666-4666-8666-666666666666',
    profileVersion: decision.draft.profileVersion,
    profileFingerprint: profile.profileFingerprint,
    semanticFingerprint,
  }
  return { ref, profile, evidence: decision.evidence }
}

describe('assembleXiweiProfile', () => {
  it('commits an unambiguous auto-commit build with a directly observed canonical name', () => {
    const decision = assemble()

    expect(decision.status).toBe('COMMITTABLE')
    if (decision.status !== 'COMMITTABLE') return
    expect(decision.draft.identity.canonicalName).toMatchObject({ state: 'OBSERVED', value: 'Aurora 5000' })
    expect(decision.draft.capabilities.oem.state).toBe('UNKNOWN')
    expect('value' in decision.draft.capabilities.oem).toBe(false)
    expect(decision.draft.profileVersion).toBe('profile/2')
    // The committable draft must pass the existing V2.2 structured-ingestion boundary.
    const prepared = prepareStructuredProductQualificationProfileIngestion({
      profile: decision.draft,
      evidence: decision.evidence,
      effectiveAt: AS_OF,
    })
    expect(prepared.semanticFingerprint).toMatch(/^[0-9a-f]{64}$/)
  })

  it('translates knowledge evidence references without collapsing tenant or source provenance', () => {
    const decision = assemble()

    expect(decision.status).toBe('COMMITTABLE')
    if (decision.status !== 'COMMITTABLE') return
    expect(decision.evidence).toEqual([{
      id: 'ke-1',
      tenantId: TENANT_ID,
      referenceKind: 'KNOWLEDGE_EVIDENCE',
    }])
    expect(decision.draft.evidenceRefs).toEqual(['ke-1'])
  })

  it('stops when the evidence bundle contains a reference kind the profile store cannot preserve', () => {
    const bundle = cleanBundle()
    const unsupported = structuredClone(bundle)
    unsupported.evidenceRefs[0]!.referenceKind = 'human_review'
    unsupported.fingerprint = createHash('sha256')
      .update(xiweiEvidenceBundleFingerprintInput(unsupported))
      .digest('hex')

    const decision = assemble({ bundle: unsupported, sourceBundle: sourceBundle(unsupported) })

    expect(decision.status).toBe('STOPPED')
    if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('EVIDENCE_KIND_UNSUPPORTED')
  })

  it('forces REVIEW_REQUIRED under PROPOSE_ONLY even for an unambiguous profile', () => {
    const decision = assemble({ reviewPolicy: 'PROPOSE_ONLY' })

    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status !== 'REVIEW_REQUIRED') return
    expect(decision.reasons).toEqual(['REVIEW_POLICY_PROPOSE_ONLY'])
    expect(decision.proposal.targetProfileVersion).toBe('profile/2')
    expect(decision.proposal.sourceBundle).toEqual(sourceBundle(cleanBundle()))
    expect(decision.proposal.evidenceDescriptors).toEqual([{
      id: 'ke-1', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE',
    }])
    expect(xiweiProfileProposalSchema.parse(decision.proposal)).toEqual(decision.proposal)
  })

  it('stops when the declared source bundle version or fingerprint does not bind the supplied bundle', () => {
    const bundle = cleanBundle()
    for (const forged of [
      { ...sourceBundle(bundle), version: 'bundle/forged' },
      { ...sourceBundle(bundle), fingerprint: '0'.repeat(64) },
    ]) {
      const decision = assemble({ bundle, sourceBundle: forged })
      expect(decision.status).toBe('STOPPED')
      if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('BUNDLE_REFERENCE_MISMATCH')
    }
  })

  it('stops when bundle content no longer matches its own fingerprint', () => {
    const bundle = cleanBundle()
    const tampered = structuredClone(bundle)
    tampered.warnings.push('tampered after fingerprinting')

    const decision = assemble({ bundle: tampered, sourceBundle: sourceBundle(tampered) })

    expect(decision.status).toBe('STOPPED')
    if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('BUNDLE_FINGERPRINT_MISMATCH')
  })

  it('stops instead of emitting a proposal that violates the minimum evidence contract', () => {
    const bundle = bundleWith([], [])
    const decision = assemble({
      bundle,
      sourceBundle: sourceBundle(bundle),
      reviewPolicy: 'PROPOSE_ONLY',
    })

    expect(decision.status).toBe('STOPPED')
    if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('INSUFFICIENT_EVIDENCE')
  })

  it('fails closed on an unknown review policy at the runtime boundary', () => {
    const decision = assemble({ reviewPolicy: 'AUTO_COMMIT_SOMEHOW' })

    expect(decision.status).toBe('STOPPED')
    if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('REVIEW_POLICY_INVALID')
  })

  it('forces REVIEW_REQUIRED when any fact is contradicted', () => {
    const bundle = bundleWith(
      [nameObservation(), nameObservation({ value: 'Borealis 900', segmentIds: ['seg-2'] })],
      [segment(), segment({ segmentId: 'seg-2', evidenceId: 'ke-2' })],
    )
    const decision = assemble({ bundle })

    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status !== 'REVIEW_REQUIRED') return
    expect(decision.reasons).toContain('CONTRADICTION_PRESENT:identity.canonicalName')
  })

  it('forces REVIEW_REQUIRED when expired critical evidence would be treated as current', () => {
    const bundle = bundleWith([nameObservation({
      observedAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:00:00.000Z',
    })])
    const decision = assemble({ bundle })

    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status !== 'REVIEW_REQUIRED') return
    expect(decision.reasons).toContain('STALE_CRITICAL_FACT:identity.canonicalName')
    expect(decision.reasons).toContain('CANONICAL_NAME_NOT_OBSERVED')
  })

  it('re-evaluates evidence freshness at effectiveAt instead of trusting an older bundle evaluation', () => {
    const bundle = bundleWith([nameObservation({
      observedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2026-08-20T00:00:00.000Z',
    })])
    const decision = assemble({
      bundle,
      sourceBundle: sourceBundle(bundle),
      effectiveAt: '2026-09-01T00:00:00.000Z',
    })

    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status !== 'REVIEW_REQUIRED') return
    expect(decision.reasons).toContain('STALE_CRITICAL_FACT:identity.canonicalName')
    expect(decision.proposal.draft.identity.canonicalName).toMatchObject({
      state: 'STALE',
      expiresAt: '2026-08-20T00:00:00.000Z',
    })
  })

  it('stops when effectiveAt is invalid or precedes evidence capture', () => {
    for (const effectiveAt of ['not-a-date', '2026-07-01T00:00:00.000Z']) {
      const decision = assemble({ effectiveAt })
      expect(decision.status).toBe('STOPPED')
      if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('EFFECTIVE_AT_INVALID')
    }
  })

  it('stops a refresh whose predecessor fingerprint changed instead of writing over history', () => {
    const committed = assemble()
    if (committed.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE')
    const predecessor = predecessorFrom(committed)
    const tampered = {
      ...predecessor,
      ref: { ...predecessor.ref, profileFingerprint: '0'.repeat(64) },
    }
    const decision = assemble({
      targetProfileVersion: 'profile/3',
      predecessor: tampered,
    })

    expect(decision.status).toBe('STOPPED')
    if (decision.status !== 'STOPPED') return
    expect(decision.reasonCode).toBe('PREDECESSOR_CHANGED')
  })

  it('stops a refresh whose predecessor identity does not match the profile version', () => {
    const committed = assemble()
    if (committed.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE')
    const predecessor = predecessorFrom(committed)
    const renamed = {
      ...predecessor,
      ref: { ...predecessor.ref, profileVersion: 'profile/99' },
    }
    const decision = assemble({ targetProfileVersion: 'profile/3', predecessor: renamed })

    expect(decision.status).toBe('STOPPED')
    if (decision.status !== 'STOPPED') return
    expect(decision.reasonCode).toBe('PREDECESSOR_CHANGED')
  })

  it('stops a refresh whose predecessor evidence descriptors cross tenant scope', () => {
    const committed = assemble()
    if (committed.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE')
    const predecessor = predecessorFrom(committed)
    predecessor.evidence[0] = {
      ...predecessor.evidence[0]!,
      tenantId: '99999999-9999-4999-8999-999999999999',
    }

    const decision = assemble({ targetProfileVersion: 'profile/3', predecessor })

    expect(decision.status).toBe('STOPPED')
    if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('PREDECESSOR_CHANGED')
  })

  it('commits a refresh bound to the exact predecessor identity and fingerprints', () => {
    const committed = assemble()
    if (committed.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE')
    const predecessor = predecessorFrom(committed)
    const refreshed = bundleWith([
      nameObservation(),
      {
        criterion: 'identity.aliases',
        assertionKind: 'VALUE',
        value: ['Aurora 5K'],
        reason: 'The datasheet lists an alias.',
        confidence: 0.7,
        segmentIds: ['seg-1'],
      },
    ])
    const decision = assemble({
      bundle: refreshed,
      targetProfileVersion: 'profile/3',
      predecessor,
    })

    expect(decision.status).toBe('COMMITTABLE')
    if (decision.status !== 'COMMITTABLE') return
    expect(decision.draft.identity.aliases).toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })
    expect(predecessor.profile.profileVersion).toBe('profile/2')
  })
})

describe('diffXiweiProfiles', () => {
  function previousProfile(): {
    ref: XiweiProfileVersionRef
    profile: ProductQualificationProfile
    evidence: ProductQualificationEvidenceDescriptor[]
  } {
    const committed = assemble()
    if (committed.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE')
    return predecessorFrom(committed)
  }

  function nextDraft(mutate: (draft: ProductQualificationProfileDraft) => void = () => {}): ProductQualificationProfileDraft {
    const committed = assemble()
    if (committed.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE')
    const draft = structuredClone(committed.draft)
    draft.profileVersion = 'profile/3'
    mutate(draft)
    return draft
  }

  it('emits exact criterion-level changes bound to the exact predecessor', () => {
    const previous = previousProfile()
    const next = nextDraft((draft) => {
      draft.identity.aliases = observedProfileFact(['Aurora 5K'], ['ke-1'])
      draft.identity.canonicalName = observedProfileFact('Aurora 6000', ['ke-1'])
    })

    const diff = diffXiweiProfiles(previous, { profile: next })

    expect(xiweiProfileDiffSchema.parse(diff)).toEqual(diff)
    expect(diff.predecessor).toEqual(previous.ref)
    expect(diff.targetProfileVersion).toBe('profile/3')
    expect(diff.entries).toHaveLength(27)
    const byCriterion = new Map(diff.entries.map((entry) => [entry.criterion, entry]))
    expect(byCriterion.get('identity.aliases')?.change).toBe('ADDED')
    expect(byCriterion.get('identity.canonicalName')?.change).toBe('CHANGED')
    expect(byCriterion.get('capabilities.oem')?.change).toBe('UNCHANGED')
    expect(byCriterion.get('identity.aliases')?.next).toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })
  })

  it('classifies removed, contradicted, and stale criteria distinctly', () => {
    const previous = previousProfile()
    const next = nextDraft((draft) => {
      draft.identity.canonicalName = { state: 'UNKNOWN', evidenceRefs: [], reason: 'Evidence withdrawn.' }
      draft.capabilities.certifications = {
        state: 'CONTRADICTED',
        evidenceRefs: ['ke-1'],
        reason: 'Certification records conflict.',
        contradiction: { evidenceRefs: ['ke-1'], reason: 'Certification records conflict.' },
      }
      draft.capabilities.materials = {
        state: 'STALE',
        evidenceRefs: ['ke-1'],
        reason: 'The declaration expired.',
        expiresAt: '2026-01-01T00:00:00.000Z',
      }
    })

    const diff = diffXiweiProfiles(previous, { profile: next })
    const byCriterion = new Map(diff.entries.map((entry) => [entry.criterion, entry]))
    expect(byCriterion.get('identity.canonicalName')?.change).toBe('REMOVED')
    expect(byCriterion.get('capabilities.certifications')?.change).toBe('CONTRADICTED')
    expect(byCriterion.get('capabilities.materials')?.change).toBe('STALE')
  })

  it('is stable under reordered next-profile lists and does not mutate either input', () => {
    const previous = previousProfile()
    const next = nextDraft((draft) => {
      draft.identity.aliases = observedProfileFact(['B', 'A'], ['ke-1'])
    })
    const reordered = structuredClone(next)
    reordered.identity.aliases = observedProfileFact(['A', 'B'], ['ke-1'])
    const previousSnapshot = JSON.stringify(previous)
    const nextSnapshot = JSON.stringify(next)

    const first = diffXiweiProfiles(previous, { profile: next })
    const second = diffXiweiProfiles(previous, { profile: reordered })

    expect(second).toEqual(first)
    expect(JSON.stringify(previous)).toBe(previousSnapshot)
    expect(JSON.stringify(next)).toBe(nextSnapshot)
  })

  it('refuses to diff against a predecessor reference that does not match the profile', () => {
    const previous = previousProfile()
    const forged = {
      ...previous,
      ref: { ...previous.ref, profileFingerprint: '0'.repeat(64) },
    }

    expect(() => diffXiweiProfiles(forged, { profile: nextDraft() })).toThrow('XIWEI_DIFF_PREDECESSOR_MISMATCH')
  })

  it('refuses to diff when the predecessor semantic fingerprint does not match its evidence', () => {
    const previous = previousProfile()
    const forged = {
      ...previous,
      ref: { ...previous.ref, semanticFingerprint: '0'.repeat(64) },
    }

    expect(() => diffXiweiProfiles(forged, { profile: nextDraft() })).toThrow('XIWEI_DIFF_PREDECESSOR_MISMATCH')
  })

  it('refuses to diff when predecessor evidence descriptors cross tenant scope', () => {
    const previous = previousProfile()
    const forged = structuredClone(previous)
    forged.evidence[0]!.tenantId = '99999999-9999-4999-8999-999999999999'

    expect(() => diffXiweiProfiles(forged, { profile: nextDraft() })).toThrow('XIWEI_DIFF_PREDECESSOR_MISMATCH')
  })
})
