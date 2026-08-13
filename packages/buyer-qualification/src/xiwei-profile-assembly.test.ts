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
  assembleXiweiRefresh,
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
  normalizeOverrides: Record<string, unknown> = {},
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
    ...normalizeOverrides,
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

function sourceBundle(bundle: XiweiProductEvidenceBundleDraft, artifactId = 'artifact-bundle-1'): XiweiArtifactRef {
  return {
    artifactId,
    artifactType: 'product_evidence_bundle',
    schemaVersion: 'xiwei-product-evidence-bundle/1',
    version: bundle.bundleVersion,
    fingerprint: bundle.fingerprint,
  }
}

function bundlePair(bundle: XiweiProductEvidenceBundleDraft, artifactId: string) {
  return { bundle, sourceBundle: sourceBundle(bundle, artifactId) }
}

function committedPredecessor(
  bundle: XiweiProductEvidenceBundleDraft = cleanBundle(),
  targetProfileVersion = 'profile/2',
) {
  const decision = assembleXiweiProfile({
    bundle,
    targetProfileVersion,
    effectiveAt: AS_OF,
    reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS',
    sourceBundle: sourceBundle(bundle),
  })
  if (decision.status !== 'COMMITTABLE') throw new Error('expected COMMITTABLE predecessor build')
  return predecessorFrom(decision)
}

function refresh(overrides: Record<string, unknown> = {}) {
  const pairs = (overrides.bundles as Array<ReturnType<typeof bundlePair>> | undefined)
    ?? [bundlePair(cleanBundle(), 'artifact-bundle-1')]
  const predecessor = (overrides.predecessor as ReturnType<typeof committedPredecessor> | undefined)
    ?? committedPredecessor()
  return assembleXiweiRefresh({
    predecessor,
    bundles: pairs,
    targetProfileVersion: 'profile/3',
    effectiveAt: AS_OF,
    reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS',
    ...overrides,
  })
}

function recalibrationRef(): XiweiArtifactRef {
  return {
    artifactId: 'artifact-recal-1',
    artifactType: 'approved_recalibration',
    schemaVersion: 'xiwei-approved-recalibration/1',
    version: 'recal/1',
    fingerprint: 'c'.repeat(64),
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
    expect(decision.proposal.operation).toBe('build-product-profile')
    if (decision.proposal.operation !== 'build-product-profile') return
    expect(decision.proposal.targetProfileVersion).toBe('profile/2')
    expect(decision.proposal.sourceBundles).toEqual([sourceBundle(cleanBundle())])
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

})

describe('assembleXiweiRefresh', () => {
  it('commits a one-bundle refresh bound to the exact predecessor identity and fingerprints', () => {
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
    const predecessor = committedPredecessor()
    const decision = refresh({ bundles: [bundlePair(refreshed, 'artifact-bundle-1')], predecessor })

    expect(decision.status).toBe('COMMITTABLE')
    if (decision.status !== 'COMMITTABLE') return
    expect(decision.draft.identity.aliases).toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })
    expect(decision.draft.identity.canonicalName).toMatchObject({ state: 'OBSERVED', value: 'Aurora 5000' })
    expect(predecessor.profile.profileVersion).toBe('profile/2')
  })

  it('merges two complementary bundles and twenty bundles commit within the bound', () => {
    const aliasBundle = bundleWith([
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
    const materialBundle = bundleWith([
      nameObservation(),
      {
        criterion: 'capabilities.materials',
        assertionKind: 'VALUE',
        value: ['chrome steel'],
        reason: 'The datasheet lists the material.',
        confidence: 0.8,
        segmentIds: ['seg-1'],
      },
    ])
    const two = refresh({
      bundles: [bundlePair(aliasBundle, 'artifact-bundle-1'), bundlePair(materialBundle, 'artifact-bundle-2')],
    })
    expect(two.status).toBe('COMMITTABLE')
    if (two.status !== 'COMMITTABLE') return
    expect(two.draft.identity.aliases).toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })
    expect(two.draft.capabilities.materials).toMatchObject({ state: 'OBSERVED', value: ['chrome steel'] })

    const twenty = refresh({
      bundles: Array.from({ length: 20 }, (_, index) =>
        bundlePair(cleanBundle(), `artifact-bundle-${index + 1}`)),
    })
    expect(twenty.status).toBe('COMMITTABLE')
  })

  it('stops when the bundle count leaves the one-to-twenty bound', () => {
    for (const bundles of [
      [],
      Array.from({ length: 21 }, (_, index) => bundlePair(cleanBundle(), `artifact-bundle-${index + 1}`)),
    ]) {
      const decision = refresh({ bundles })
      expect(decision.status).toBe('STOPPED')
      if (decision.status === 'STOPPED') expect(decision.reasonCode).toBe('BUNDLE_COUNT_INVALID')
    }
  })

  it('is semantically and fingerprint stable under reordered bundle input', () => {
    const aliasBundle = bundleWith([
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
    const materialBundle = bundleWith([
      nameObservation(),
      {
        criterion: 'capabilities.materials',
        assertionKind: 'VALUE',
        value: ['chrome steel'],
        reason: 'The datasheet lists the material.',
        confidence: 0.8,
        segmentIds: ['seg-1'],
      },
    ])
    const forward = refresh({
      bundles: [bundlePair(aliasBundle, 'artifact-bundle-a'), bundlePair(materialBundle, 'artifact-bundle-b')],
      reviewPolicy: 'PROPOSE_ONLY',
    })
    const reversed = refresh({
      bundles: [bundlePair(materialBundle, 'artifact-bundle-b'), bundlePair(aliasBundle, 'artifact-bundle-a')],
      reviewPolicy: 'PROPOSE_ONLY',
    })

    expect(reversed).toEqual(forward)
    expect(forward.status).toBe('REVIEW_REQUIRED')
    if (forward.status !== 'REVIEW_REQUIRED') return
    expect(forward.proposal.sourceBundles.map((ref) => ref.artifactId))
      .toEqual(['artifact-bundle-a', 'artifact-bundle-b'])
  })

  it('stops on cross-tenant or cross-product bundles and on predecessor drift', () => {
    const otherTenantBundle = bundleWith([nameObservation({
      segmentIds: ['seg-x'],
    })], [segment({
      segmentId: 'seg-x',
      evidenceId: 'ke-x',
      tenantId: '99999999-9999-4999-8999-999999999999',
    })], { tenantId: '99999999-9999-4999-8999-999999999999' })
    const crossTenant = refresh({
      bundles: [bundlePair(cleanBundle(), 'artifact-bundle-1'), bundlePair(otherTenantBundle, 'artifact-bundle-2')],
    })
    expect(crossTenant.status).toBe('STOPPED')
    if (crossTenant.status === 'STOPPED') expect(crossTenant.reasonCode).toBe('BUNDLE_SCOPE_MISMATCH')

    const singleCrossTenant = refresh({ bundles: [bundlePair(otherTenantBundle, 'artifact-bundle-2')] })
    expect(singleCrossTenant.status).toBe('STOPPED')
    if (singleCrossTenant.status === 'STOPPED') expect(singleCrossTenant.reasonCode).toBe('PREDECESSOR_CHANGED')

    const otherProductBundle = bundleWith([nameObservation()], [segment({
      productId: '99999999-9999-4999-8999-999999999999',
    })], {
      productId: '99999999-9999-4999-8999-999999999999',
    })
    const crossProduct = refresh({
      bundles: [bundlePair(cleanBundle(), 'artifact-bundle-1'), bundlePair(otherProductBundle, 'artifact-bundle-2')],
    })
    expect(crossProduct.status).toBe('STOPPED')
    if (crossProduct.status === 'STOPPED') expect(crossProduct.reasonCode).toBe('BUNDLE_SCOPE_MISMATCH')

    const predecessor = committedPredecessor()
    const tampered = {
      ...predecessor,
      ref: { ...predecessor.ref, profileFingerprint: '0'.repeat(64) },
    }
    const drifted = refresh({ predecessor: tampered })
    expect(drifted.status).toBe('STOPPED')
    if (drifted.status === 'STOPPED') expect(drifted.reasonCode).toBe('PREDECESSOR_CHANGED')

    const renamed = {
      ...predecessor,
      ref: { ...predecessor.ref, profileVersion: 'profile/99' },
    }
    expect(refresh({ predecessor: renamed }).status).toBe('STOPPED')

    const crossTenantEvidence = committedPredecessor()
    crossTenantEvidence.evidence[0] = {
      ...crossTenantEvidence.evidence[0]!,
      tenantId: '99999999-9999-4999-8999-999999999999',
    }
    const evidenceDrift = refresh({ predecessor: crossTenantEvidence })
    expect(evidenceDrift.status).toBe('STOPPED')
    if (evidenceDrift.status === 'STOPPED') expect(evidenceDrift.reasonCode).toBe('PREDECESSOR_CHANGED')
  })

  it('stops on forged bundle references, tampered content, and duplicate artifact identities', () => {
    const bundle = cleanBundle()
    const forgedVersion = refresh({
      bundles: [{ bundle, sourceBundle: { ...sourceBundle(bundle), version: 'bundle/forged' } }],
    })
    expect(forgedVersion.status).toBe('STOPPED')
    if (forgedVersion.status === 'STOPPED') expect(forgedVersion.reasonCode).toBe('BUNDLE_REFERENCE_MISMATCH')

    const tampered = structuredClone(bundle)
    tampered.warnings.push('tampered after fingerprinting')
    const tamperedDecision = refresh({
      bundles: [{ bundle: tampered, sourceBundle: sourceBundle(tampered) }],
    })
    expect(tamperedDecision.status).toBe('STOPPED')
    if (tamperedDecision.status === 'STOPPED') expect(tamperedDecision.reasonCode).toBe('BUNDLE_FINGERPRINT_MISMATCH')

    const duplicate = refresh({
      bundles: [bundlePair(bundle, 'artifact-bundle-1'), bundlePair(bundle, 'artifact-bundle-1')],
    })
    expect(duplicate.status).toBe('STOPPED')
    if (duplicate.status === 'STOPPED') expect(duplicate.reasonCode).toBe('DUPLICATE_SOURCE_BUNDLE')

    const differentBundle = bundleWith([nameObservation(), {
      criterion: 'identity.aliases',
      assertionKind: 'VALUE',
      value: ['Aurora 5K'],
      reason: 'The datasheet lists an alias.',
      confidence: 0.7,
      segmentIds: ['seg-1'],
    }])
    const sameIdentityDifferentFingerprint = [
      bundlePair(bundle, 'artifact-bundle-1'),
      bundlePair(differentBundle, 'artifact-bundle-1'),
    ]
    expect(sameIdentityDifferentFingerprint[0]!.sourceBundle.fingerprint)
      .not.toBe(sameIdentityDifferentFingerprint[1]!.sourceBundle.fingerprint)
    const conflictingIdentity = refresh({ bundles: sameIdentityDifferentFingerprint })
    expect(conflictingIdentity.status).toBe('STOPPED')
    if (conflictingIdentity.status === 'STOPPED') expect(conflictingIdentity.reasonCode).toBe('DUPLICATE_SOURCE_BUNDLE')
  })

  it('allows identical duplicate evidence ids but stops on conflicting duplicate content', () => {
    const first = bundleWith([nameObservation()], [segment({ evidenceId: 'ke-shared' })])
    const identical = bundleWith([nameObservation()], [segment({ evidenceId: 'ke-shared' })])
    const merged = refresh({
      predecessor: committedPredecessor(first),
      bundles: [bundlePair(first, 'artifact-bundle-1'), bundlePair(identical, 'artifact-bundle-2')],
    })
    expect(merged.status).toBe('COMMITTABLE')
    if (merged.status !== 'COMMITTABLE') return
    expect(merged.draft.evidenceRefs).toEqual(['ke-shared'])
    expect(merged.evidence).toEqual([{ id: 'ke-shared', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' }])

    const conflicting = bundleWith([nameObservation()], [segment({
      evidenceId: 'ke-shared',
      claim: 'A different claim under the same evidence identity.',
    })])
    const conflict = refresh({
      predecessor: committedPredecessor(first),
      bundles: [bundlePair(first, 'artifact-bundle-1'), bundlePair(conflicting, 'artifact-bundle-2')],
    })
    expect(conflict.status).toBe('STOPPED')
    if (conflict.status === 'STOPPED') expect(conflict.reasonCode).toBe('CONFLICTING_DUPLICATE_EVIDENCE')
  })

  it('never lets new UNKNOWN or stale facts erase a supported predecessor fact', () => {
    const predecessorBundle = bundleWith([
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
    const predecessor = committedPredecessor(predecessorBundle)

    const unknownOverlay = refresh({ predecessor, bundles: [bundlePair(cleanBundle(), 'artifact-bundle-9')] })
    expect(unknownOverlay.status).toBe('COMMITTABLE')
    if (unknownOverlay.status !== 'COMMITTABLE') return
    expect(unknownOverlay.draft.identity.aliases)
      .toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })

    const staleBundle = bundleWith([nameObservation(), {
      criterion: 'identity.aliases',
      assertionKind: 'VALUE',
      value: ['Aurora 5K Max'],
      reason: 'An old datasheet lists a different alias.',
      confidence: 0.7,
      segmentIds: ['seg-1'],
      observedAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:00:00.000Z',
    }])
    const staleOverlay = refresh({ predecessor, bundles: [bundlePair(staleBundle, 'artifact-bundle-8')] })
    expect(staleOverlay.status).toBe('COMMITTABLE')
    if (staleOverlay.status !== 'COMMITTABLE') return
    expect(staleOverlay.draft.identity.aliases)
      .toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })
  })

  it('merges compatible scalars, unions sets, and contradicts incompatible scalars and keyed specifications', () => {
    const capacity = (value: number, confidence: number) => bundleWith([
      nameObservation(),
      {
        criterion: 'commercial.annualCapacity',
        assertionKind: 'VALUE',
        value,
        reason: 'The datasheet states capacity.',
        confidence,
        segmentIds: ['seg-1'],
      },
    ])
    const compatible = refresh({
      predecessor: committedPredecessor(capacity(120000, 0.9)),
      bundles: [bundlePair(capacity(120000, 0.6), 'artifact-bundle-2')],
    })
    expect(compatible.status).toBe('COMMITTABLE')
    if (compatible.status !== 'COMMITTABLE') return
    expect(compatible.draft.commercial.annualCapacity)
      .toMatchObject({ state: 'OBSERVED', value: 120000, confidence: 0.6 })

    const incompatible = refresh({
      predecessor: committedPredecessor(capacity(120000, 0.9)),
      bundles: [bundlePair(capacity(60000, 0.9), 'artifact-bundle-2')],
    })
    expect(incompatible.status).toBe('REVIEW_REQUIRED')
    if (incompatible.status !== 'REVIEW_REQUIRED') return
    expect(incompatible.reasons).toContain('CONTRADICTION_PRESENT:commercial.annualCapacity')

    const aliasPredecessor = committedPredecessor(bundleWith([
      nameObservation(),
      {
        criterion: 'identity.aliases',
        assertionKind: 'VALUE',
        value: ['Aurora 5K'],
        reason: 'The datasheet lists an alias.',
        confidence: 0.7,
        segmentIds: ['seg-1'],
      },
    ]))
    const unionBundle = bundleWith([
      nameObservation(),
      {
        criterion: 'identity.aliases',
        assertionKind: 'VALUE',
        value: ['A5K', 'Aurora 5K'],
        reason: 'The catalogue lists more aliases.',
        confidence: 0.8,
        segmentIds: ['seg-1'],
      },
    ])
    const unioned = refresh({ predecessor: aliasPredecessor, bundles: [bundlePair(unionBundle, 'artifact-bundle-2')] })
    expect(unioned.status).toBe('COMMITTABLE')
    if (unioned.status !== 'COMMITTABLE') return
    expect(unioned.draft.identity.aliases).toMatchObject({ state: 'OBSERVED', value: ['A5K', 'Aurora 5K'] })

    const specifications = (value: string) => bundleWith([
      nameObservation(),
      {
        criterion: 'capabilities.specifications',
        assertionKind: 'VALUE',
        value: [{ key: 'bore', value, unit: 'mm' }],
        reason: 'The datasheet states the bore.',
        confidence: 0.9,
        segmentIds: ['seg-1'],
      },
    ])
    const specConflict = refresh({
      predecessor: committedPredecessor(specifications('20')),
      bundles: [bundlePair(specifications('25'), 'artifact-bundle-2')],
    })
    expect(specConflict.status).toBe('REVIEW_REQUIRED')
    if (specConflict.status !== 'REVIEW_REQUIRED') return
    expect(specConflict.reasons).toContain('CONTRADICTION_PRESENT:capabilities.specifications')
    expect(specConflict.proposal.draft.capabilities.specifications.state).toBe('CONTRADICTED')

    const specUnion = refresh({
      predecessor: committedPredecessor(specifications('20')),
      bundles: [bundlePair(bundleWith([
        nameObservation(),
        {
          criterion: 'capabilities.specifications',
          assertionKind: 'VALUE',
          value: [{ key: 'weight', value: '0.1', unit: 'kg' }],
          reason: 'The datasheet states the weight.',
          confidence: 0.9,
          segmentIds: ['seg-1'],
        },
      ]), 'artifact-bundle-2')],
    })
    expect(specUnion.status).toBe('COMMITTABLE')
    if (specUnion.status !== 'COMMITTABLE') return
    expect(specUnion.draft.capabilities.specifications).toMatchObject({
      state: 'OBSERVED',
      value: [{ key: 'bore', value: '20', unit: 'mm' }, { key: 'weight', value: '0.1', unit: 'kg' }],
    })
  })

  it('lets compatible OBSERVED outrank INFERRED and contradicts incompatible or NOT_APPLICABLE clashes', () => {
    const aliasRule = {
      ruleId: 'xiwei-rule-alias-v1',
      criterion: 'identity.aliases' as const,
      derive: () => ({ value: ['Aurora 5K'], inputEvidenceRefs: ['ke-1'] }),
    }
    const inferredPredecessor = committedPredecessor(bundleWith(
      [nameObservation()],
      [segment()],
      { inferenceRules: [aliasRule] },
    ))
    expect(inferredPredecessor.profile.identity.aliases.state).toBe('INFERRED')

    const observedBundle = bundleWith([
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
    const observedWins = refresh({
      predecessor: inferredPredecessor,
      bundles: [bundlePair(observedBundle, 'artifact-bundle-2')],
    })
    expect(observedWins.status).toBe('COMMITTABLE')
    if (observedWins.status !== 'COMMITTABLE') return
    expect(observedWins.draft.identity.aliases)
      .toMatchObject({ state: 'OBSERVED', value: ['Aurora 5K'] })

    const capacityRule = {
      ruleId: 'xiwei-rule-capacity-v1',
      criterion: 'commercial.annualCapacity' as const,
      derive: () => ({ value: 120000, inputEvidenceRefs: ['ke-1'] }),
    }
    const inferredCapacity = committedPredecessor(bundleWith(
      [nameObservation()],
      [segment()],
      { inferenceRules: [capacityRule] },
    ))
    const conflictingCapacity = bundleWith([
      nameObservation(),
      {
        criterion: 'commercial.annualCapacity',
        assertionKind: 'VALUE',
        value: 60000,
        reason: 'The datasheet states a different capacity.',
        confidence: 0.9,
        segmentIds: ['seg-1'],
      },
    ])
    const incompatible = refresh({
      predecessor: inferredCapacity,
      bundles: [bundlePair(conflictingCapacity, 'artifact-bundle-2')],
    })
    expect(incompatible.status).toBe('REVIEW_REQUIRED')
    if (incompatible.status !== 'REVIEW_REQUIRED') return
    expect(incompatible.reasons).toContain('CONTRADICTION_PRESENT:commercial.annualCapacity')

    const oemPredecessor = committedPredecessor(bundleWith([
      nameObservation(),
      {
        criterion: 'capabilities.oem',
        assertionKind: 'VALUE',
        value: true,
        reason: 'The datasheet offers OEM.',
        confidence: 0.9,
        segmentIds: ['seg-1'],
      },
    ]))
    const notApplicableBundle = bundleWith([
      nameObservation(),
      {
        criterion: 'capabilities.oem',
        assertionKind: 'NOT_APPLICABLE',
        reason: 'The datasheet states resale only.',
        confidence: 0.9,
        segmentIds: ['seg-1'],
      },
    ])
    const clash = refresh({
      predecessor: oemPredecessor,
      bundles: [bundlePair(notApplicableBundle, 'artifact-bundle-2')],
    })
    expect(clash.status).toBe('REVIEW_REQUIRED')
    if (clash.status !== 'REVIEW_REQUIRED') return
    expect(clash.reasons).toContain('CONTRADICTION_PRESENT:capabilities.oem')
  })

  it('merges evidence conservatively: unique sorted refs, minimum confidence, conservative times', () => {
    const timedPredecessor = committedPredecessor(bundleWith([nameObservation({
      confidence: 0.9,
      observedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2026-09-01T00:00:00.000Z',
    })]))
    const newer = bundleWith([nameObservation({
      confidence: 0.6,
      observedAt: '2026-08-05T00:00:00.000Z',
      expiresAt: '2026-08-20T00:00:00.000Z',
      segmentIds: ['seg-2'],
    })], [segment({ segmentId: 'seg-2', evidenceId: 'ke-2', confidence: 0.6 })])
    const decision = refresh({
      predecessor: timedPredecessor,
      bundles: [bundlePair(newer, 'artifact-bundle-2')],
    })

    expect(decision.status).toBe('COMMITTABLE')
    if (decision.status !== 'COMMITTABLE') return
    expect(decision.draft.identity.canonicalName).toMatchObject({
      state: 'OBSERVED',
      value: 'Aurora 5000',
      evidenceRefs: ['ke-1', 'ke-2'],
      confidence: 0.6,
      observedAt: '2026-08-05T00:00:00.000Z',
      expiresAt: '2026-08-20T00:00:00.000Z',
    })
    expect(decision.draft.evidenceRefs).toEqual(['ke-1', 'ke-2'])
  })

  it('forces review on target/exclusion overlap and never weakens a hard exclusion', () => {
    const exclusionPredecessor = committedPredecessor(bundleWith([
      nameObservation(),
      {
        criterion: 'markets.excludedCountries',
        assertionKind: 'VALUE',
        value: ['CN'],
        reason: 'Export control excludes this market.',
        confidence: 0.95,
        segmentIds: ['seg-1'],
      },
    ]))

    const retained = refresh({
      predecessor: exclusionPredecessor,
      bundles: [bundlePair(cleanBundle(), 'artifact-bundle-2')],
    })
    expect(retained.status).toBe('COMMITTABLE')
    if (retained.status !== 'COMMITTABLE') return
    expect(retained.draft.markets.excludedCountries).toMatchObject({ state: 'OBSERVED', value: ['CN'] })

    const overlapBundle = bundleWith([
      nameObservation(),
      {
        criterion: 'markets.targetCountries',
        assertionKind: 'VALUE',
        value: ['CN'],
        reason: 'A new document targets the excluded market.',
        confidence: 0.8,
        segmentIds: ['seg-1'],
      },
    ])
    const overlap = refresh({
      predecessor: exclusionPredecessor,
      bundles: [bundlePair(overlapBundle, 'artifact-bundle-2')],
    })
    expect(overlap.status).toBe('REVIEW_REQUIRED')
    if (overlap.status !== 'REVIEW_REQUIRED') return
    expect(overlap.reasons).toContain('TARGET_EXCLUSION_OVERLAP:markets.targetCountries')
    expect(overlap.proposal.draft.markets.excludedCountries).toMatchObject({ state: 'OBSERVED', value: ['CN'] })

    const staleExclusionPredecessor = committedPredecessor(bundleWith([
      nameObservation(),
      {
        criterion: 'markets.excludedCountries',
        assertionKind: 'VALUE',
        value: ['CN'],
        reason: 'Export control excludes this market.',
        confidence: 0.95,
        segmentIds: ['seg-1'],
        observedAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2026-08-15T00:00:00.000Z',
      },
    ]))
    const weakened = refresh({
      predecessor: staleExclusionPredecessor,
      bundles: [bundlePair(cleanBundle(), 'artifact-bundle-2')],
      effectiveAt: '2026-08-20T00:00:00.000Z',
    })
    expect(weakened.status).toBe('REVIEW_REQUIRED')
    if (weakened.status !== 'REVIEW_REQUIRED') return
    expect(weakened.reasons).toContain('HARD_EXCLUSION_WEAKENED:markets.excludedCountries')
  })

  it('carries exact refresh lineage in the proposal and never mutates the predecessor or bundles', () => {
    const predecessor = committedPredecessor()
    const first = cleanBundle()
    const second = bundleWith([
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
    const pairs = [bundlePair(second, 'artifact-bundle-b'), bundlePair(first, 'artifact-bundle-a')]
    const predecessorSnapshot = JSON.stringify(predecessor)
    const pairsSnapshot = JSON.stringify(pairs)

    const decision = refresh({ predecessor, bundles: pairs, reviewPolicy: 'PROPOSE_ONLY' })

    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status !== 'REVIEW_REQUIRED') return
    expect(decision.reasons).toEqual(['REVIEW_POLICY_PROPOSE_ONLY'])
    expect(decision.proposal.operation).toBe('refresh-product-profile')
    if (decision.proposal.operation !== 'refresh-product-profile') return
    expect(decision.proposal.predecessor).toEqual(predecessor.ref)
    expect(decision.proposal.sourceBundles.map((ref) => ref.artifactId))
      .toEqual(['artifact-bundle-a', 'artifact-bundle-b'])
    expect(xiweiProfileProposalSchema.parse(decision.proposal)).toEqual(decision.proposal)
    expect(JSON.stringify(predecessor)).toBe(predecessorSnapshot)
    expect(JSON.stringify(pairs)).toBe(pairsSnapshot)
  })

  it('fails closed with RECALIBRATION_CONTENT_UNAVAILABLE when only a recalibration reference exists', () => {
    const recalibration = recalibrationRef()
    const decision = refresh({ approvedRecalibration: recalibration })

    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status !== 'REVIEW_REQUIRED') return
    expect(decision.reasons).toContain('RECALIBRATION_CONTENT_UNAVAILABLE')
    expect(decision.proposal.operation).toBe('refresh-product-profile')
    if (decision.proposal.operation !== 'refresh-product-profile') return
    expect(decision.proposal.approvedRecalibration).toEqual(recalibration)
    expect(xiweiProfileProposalSchema.parse(decision.proposal)).toEqual(decision.proposal)

    const invalid = refresh({ approvedRecalibration: sourceBundle(cleanBundle()) })
    expect(invalid.status).toBe('STOPPED')
    if (invalid.status === 'STOPPED') expect(invalid.reasonCode).toBe('RECALIBRATION_REFERENCE_INVALID')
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
