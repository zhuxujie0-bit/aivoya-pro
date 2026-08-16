import { createHash } from 'node:crypto'

import {
  XIWEI_PRODUCT_CRITERIA,
  xiweiApprovedRecalibrationArtifactRefSchema,
  xiweiEvidenceBundleFingerprintInput,
  xiweiEvidenceBundleArtifactRefSchema,
  xiweiProductEvidenceBundleSchema,
  xiweiProfileDiffSchema,
  xiweiProfileProposalSchema,
  xiweiReviewPolicySchema,
  type AgentEvidenceRef,
  type XiweiArtifactRef,
  type XiweiProductCriterion,
  type XiweiProductEvidenceBundle,
  type XiweiProductFacts,
  type XiweiProfileDiff,
  type XiweiProfileProposal,
  type XiweiProfileVersionRef,
} from '@aivoya/contracts'

import {
  canonicalizeProfileString,
  canonicalizeProfileStringList,
  computeProductQualificationProfileSemanticFingerprint,
  createProductQualificationProfile,
  type ProductQualificationEvidenceDescriptor,
  type ProductQualificationProfile,
  type ProductQualificationProfileDraft,
  type QualificationFact,
} from './product-qualification-profile.js'
import { prepareStructuredProductQualificationProfileIngestion } from './structured-profile-ingestion.js'
import type { XiweiProductEvidenceBundleDraft } from './xiwei-product-evidence.js'

export type XiweiReviewPolicy = 'AUTO_COMMIT_IF_UNAMBIGUOUS' | 'PROPOSE_ONLY'

export interface XiweiProfilePredecessor {
  ref: XiweiProfileVersionRef
  profile: ProductQualificationProfile
  evidence: ProductQualificationEvidenceDescriptor[]
}

export interface XiweiProfileAssemblyInput {
  bundle: XiweiProductEvidenceBundleDraft
  targetProfileVersion: string
  effectiveAt: string
  reviewPolicy: XiweiReviewPolicy
  sourceBundle: XiweiArtifactRef
}

export interface XiweiRefreshBundlePair {
  bundle: XiweiProductEvidenceBundleDraft
  sourceBundle: XiweiArtifactRef
}

export interface XiweiRefreshAssemblyInput {
  predecessor: XiweiProfilePredecessor
  bundles: XiweiRefreshBundlePair[]
  targetProfileVersion: string
  effectiveAt: string
  reviewPolicy: XiweiReviewPolicy
  approvedRecalibration?: XiweiArtifactRef
}

export type XiweiProfileAssemblyDecision =
  | {
    status: 'COMMITTABLE'
    draft: ProductQualificationProfileDraft
    evidence: ProductQualificationEvidenceDescriptor[]
    warnings: string[]
  }
  | { status: 'REVIEW_REQUIRED'; proposal: XiweiProfileProposal; reasons: string[] }
  | { status: 'STOPPED'; reasonCode: string; summary: string }

const REFERENCE_KIND_BY_AGENT_KIND = {
  knowledge_evidence: 'KNOWLEDGE_EVIDENCE',
  canonical_external: 'CANONICAL_EXTERNAL',
  legacy_scoped: 'LEGACY_SCOPED',
} as const

const CRITICAL_GROUPS = new Set(['identity', 'capabilities', 'commercial', 'disqualifiers'])
const RFC3339_MS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/

type Fact = QualificationFact<unknown>

type ProposalLineage =
  | { operation: 'build-product-profile'; sourceBundles: [XiweiArtifactRef] }
  | {
    operation: 'refresh-product-profile'
    predecessor: XiweiProfileVersionRef
    sourceBundles: XiweiArtifactRef[]
    approvedRecalibration?: XiweiArtifactRef
  }

function stopped(reasonCode: string, summary: string): XiweiProfileAssemblyDecision {
  return { status: 'STOPPED', reasonCode, summary }
}

function validateTargetVersion(raw: string): string | XiweiProfileAssemblyDecision {
  const targetProfileVersion = raw.trim()
  if (targetProfileVersion.length === 0 || targetProfileVersion.length > 128) {
    return stopped(
      'TARGET_VERSION_INVALID',
      'The target profile version is not an opaque trimmed string of 1-128 characters.',
    )
  }
  return targetProfileVersion
}

interface ValidatedBundlePair {
  bundle: XiweiProductEvidenceBundle
  sourceBundle: XiweiArtifactRef
}

function validateSourceBundlePair(
  rawBundle: unknown,
  rawSourceBundle: unknown,
): ValidatedBundlePair | XiweiProfileAssemblyDecision {
  const parsedBundle = xiweiProductEvidenceBundleSchema.safeParse(rawBundle)
  if (!parsedBundle.success) {
    return stopped('BUNDLE_INVALID', 'The evidence bundle failed strict validation and cannot ground a profile.')
  }
  const bundle = parsedBundle.data
  const parsedSourceBundle = xiweiEvidenceBundleArtifactRefSchema.safeParse(rawSourceBundle)
  if (!parsedSourceBundle.success) {
    return stopped('BUNDLE_REFERENCE_INVALID', 'The source bundle reference failed strict validation.')
  }
  const computedBundleFingerprint = createHash('sha256')
    .update(xiweiEvidenceBundleFingerprintInput(bundle))
    .digest('hex')
  if (computedBundleFingerprint !== bundle.fingerprint) {
    return stopped(
      'BUNDLE_FINGERPRINT_MISMATCH',
      'The evidence bundle content does not match its declared fingerprint.',
    )
  }
  if (parsedSourceBundle.data.version !== bundle.bundleVersion
    || parsedSourceBundle.data.fingerprint !== bundle.fingerprint) {
    return stopped(
      'BUNDLE_REFERENCE_MISMATCH',
      'The source artifact reference does not bind the supplied evidence bundle.',
    )
  }
  return { bundle, sourceBundle: parsedSourceBundle.data }
}

function validateEffectiveAt(
  effectiveAt: string,
  bundles: Array<{ capturedAt: string; evidenceRefs: AgentEvidenceRef[] }>,
): number | XiweiProfileAssemblyDecision {
  const effectiveAtMs = Date.parse(effectiveAt)
  if (!RFC3339_MS_PATTERN.test(effectiveAt) || !Number.isFinite(effectiveAtMs)) {
    return stopped(
      'EFFECTIVE_AT_INVALID',
      'The effective time is invalid or predates its supporting evidence.',
    )
  }
  for (const bundle of bundles) {
    if (Date.parse(bundle.capturedAt) > effectiveAtMs
      || bundle.evidenceRefs.some((ref) =>
        Date.parse(ref.capturedAt) > effectiveAtMs
        || (ref.observedAt !== undefined && Date.parse(ref.observedAt) > effectiveAtMs))) {
      return stopped(
        'EFFECTIVE_AT_INVALID',
        'The effective time is invalid or predates its supporting evidence.',
      )
    }
  }
  return effectiveAtMs
}

function mapEvidenceDescriptors(
  evidenceRefs: AgentEvidenceRef[],
): ProductQualificationEvidenceDescriptor[] | XiweiProfileAssemblyDecision {
  const unsupportedEvidence = evidenceRefs.find((ref) =>
    !(ref.referenceKind in REFERENCE_KIND_BY_AGENT_KIND))
  if (unsupportedEvidence) {
    return stopped(
      'EVIDENCE_KIND_UNSUPPORTED',
      `The profile store cannot preserve evidence reference kind ${unsupportedEvidence.referenceKind}.`,
    )
  }
  return evidenceRefs.map((ref) => ({
    id: ref.id,
    tenantId: ref.tenantId,
    referenceKind: REFERENCE_KIND_BY_AGENT_KIND[
      ref.referenceKind as keyof typeof REFERENCE_KIND_BY_AGENT_KIND
    ],
  }))
}

interface AssemblyEvaluation {
  tenantId: string
  productId: string
  targetProfileVersion: string
  effectiveAt: string
  reviewPolicy: XiweiReviewPolicy
  facts: XiweiProductFacts
  evidence: ProductQualificationEvidenceDescriptor[]
  draftEvidenceRefs: string[]
  unstructuredEvidenceRefs: string[]
  warnings: string[]
  extraReasons: string[]
  lineage: ProposalLineage
}

function evaluateAssembly(evaluation: AssemblyEvaluation): XiweiProfileAssemblyDecision {
  if (evaluation.evidence.length === 0) {
    return stopped(
      'INSUFFICIENT_EVIDENCE',
      'A profile proposal or commit requires at least one closed evidence descriptor.',
    )
  }
  const draft = draftFromFacts(
    evaluation.facts,
    evaluation.tenantId,
    evaluation.productId,
    evaluation.targetProfileVersion,
    {
      evidenceRefs: evaluation.draftEvidenceRefs.map((id) => ({ id })),
      unstructuredEvidenceRefs: evaluation.unstructuredEvidenceRefs,
    },
  )

  const reasons: string[] = []
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    if (evaluation.facts[criterion].state === 'CONTRADICTED') reasons.push(`CONTRADICTION_PRESENT:${criterion}`)
  }
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    if (CRITICAL_GROUPS.has(criterion.split('.')[0] ?? '') && evaluation.facts[criterion].state === 'STALE') {
      reasons.push(`STALE_CRITICAL_FACT:${criterion}`)
    }
  }
  if (evaluation.facts['identity.canonicalName'].state !== 'OBSERVED') reasons.push('CANONICAL_NAME_NOT_OBSERVED')
  reasons.push(...evaluation.extraReasons)

  let prepared: ReturnType<typeof prepareStructuredProductQualificationProfileIngestion> | undefined
  try {
    prepared = prepareStructuredProductQualificationProfileIngestion({
      profile: draft,
      evidence: evaluation.evidence,
      effectiveAt: evaluation.effectiveAt,
    })
  } catch (error) {
    reasons.push(`INGESTION_INVALID:${error instanceof Error ? error.message : 'unknown'}`)
  }

  if (evaluation.reviewPolicy === 'PROPOSE_ONLY') reasons.push('REVIEW_POLICY_PROPOSE_ONLY')

  if (reasons.length > 0) {
    const proposal = xiweiProfileProposalSchema.parse({
      targetProfileVersion: evaluation.targetProfileVersion,
      effectiveAt: evaluation.effectiveAt,
      draft: (prepared?.draft ?? draft) as unknown as XiweiProfileProposal['draft'],
      evidenceDescriptors: prepared?.evidence ?? evaluation.evidence,
      reviewReasons: reasons,
      ...evaluation.lineage,
    })
    return { status: 'REVIEW_REQUIRED', proposal, reasons }
  }

  return {
    status: 'COMMITTABLE',
    draft: prepared!.draft,
    evidence: prepared!.evidence,
    warnings: evaluation.warnings,
  }
}

export function assembleXiweiProfile(input: XiweiProfileAssemblyInput): XiweiProfileAssemblyDecision {
  const targetProfileVersion = validateTargetVersion(input.targetProfileVersion)
  if (typeof targetProfileVersion !== 'string') return targetProfileVersion
  const parsedPolicy = xiweiReviewPolicySchema.safeParse(input.reviewPolicy)
  if (!parsedPolicy.success) {
    return stopped('REVIEW_POLICY_INVALID', 'The review policy is not a registered Xiwei policy.')
  }
  const pair = validateSourceBundlePair(input.bundle, input.sourceBundle)
  if (!('bundle' in pair)) return pair
  const effectiveAtMs = validateEffectiveAt(input.effectiveAt, [pair.bundle])
  if (typeof effectiveAtMs !== 'number') return effectiveAtMs

  const evidence = mapEvidenceDescriptors(pair.bundle.evidenceRefs)
  if (!Array.isArray(evidence)) return evidence

  const effectiveFacts = factsAtEffectiveAt(pair.bundle.facts, pair.bundle.evidenceRefs, effectiveAtMs)
  return evaluateAssembly({
    tenantId: pair.bundle.tenantId,
    productId: pair.bundle.productId,
    targetProfileVersion,
    effectiveAt: input.effectiveAt,
    reviewPolicy: parsedPolicy.data,
    facts: effectiveFacts,
    evidence,
    draftEvidenceRefs: pair.bundle.evidenceRefs.map((ref) => ref.id),
    unstructuredEvidenceRefs: pair.bundle.unstructuredEvidenceRefs,
    warnings: pair.bundle.warnings,
    extraReasons: [],
    lineage: { operation: 'build-product-profile', sourceBundles: [pair.sourceBundle] },
  })
}

// --- Deterministic multi-bundle refresh overlay ---

type MergeClass = 'stringList' | 'specifications' | 'scalar'

const MERGE_CLASS: Record<XiweiProductCriterion, MergeClass> = {
  'identity.canonicalName': 'scalar',
  'identity.aliases': 'stringList',
  'identity.productFamilies': 'stringList',
  'identity.hsCodes': 'stringList',
  'identity.applications': 'stringList',
  'identity.industries': 'stringList',
  'capabilities.certifications': 'stringList',
  'capabilities.materials': 'stringList',
  'capabilities.specifications': 'specifications',
  'capabilities.oem': 'scalar',
  'capabilities.odm': 'scalar',
  'capabilities.privateLabel': 'scalar',
  'capabilities.customization': 'scalar',
  'commercial.minimumOrderQuantity': 'scalar',
  'commercial.viableOrderSize': 'scalar',
  'commercial.annualCapacity': 'scalar',
  'commercial.leadTimeDays': 'scalar',
  'markets.targetCountries': 'stringList',
  'markets.excludedCountries': 'stringList',
  'markets.targetRegions': 'stringList',
  'buyerTargeting.preferredArchetypes': 'stringList',
  'buyerTargeting.acceptableArchetypes': 'stringList',
  'buyerTargeting.excludedArchetypes': 'stringList',
  'disqualifiers.mandatoryCertifications': 'stringList',
  'disqualifiers.unsupportedMarkets': 'stringList',
  'disqualifiers.incompatibleBuyerTypes': 'stringList',
  'disqualifiers.other': 'stringList',
}

/** Hard exclusions are never auto-removed; any weakening attempt is review. */
const HARD_EXCLUSION_CRITERIA: readonly XiweiProductCriterion[] = [
  'markets.excludedCountries',
  'buyerTargeting.excludedArchetypes',
  'disqualifiers.mandatoryCertifications',
  'disqualifiers.unsupportedMarkets',
  'disqualifiers.incompatibleBuyerTypes',
  'disqualifiers.other',
]

const TARGET_EXCLUSION_PAIRS: ReadonlyArray<readonly [XiweiProductCriterion, XiweiProductCriterion]> = [
  ['markets.targetCountries', 'markets.excludedCountries'],
  ['buyerTargeting.preferredArchetypes', 'buyerTargeting.excludedArchetypes'],
  ['buyerTargeting.acceptableArchetypes', 'buyerTargeting.excludedArchetypes'],
]

export function assembleXiweiRefresh(input: XiweiRefreshAssemblyInput): XiweiProfileAssemblyDecision {
  const targetProfileVersion = validateTargetVersion(input.targetProfileVersion)
  if (typeof targetProfileVersion !== 'string') return targetProfileVersion
  const parsedPolicy = xiweiReviewPolicySchema.safeParse(input.reviewPolicy)
  if (!parsedPolicy.success) {
    return stopped('REVIEW_POLICY_INVALID', 'The review policy is not a registered Xiwei policy.')
  }
  if (!Array.isArray(input.bundles) || input.bundles.length < 1 || input.bundles.length > 20) {
    return stopped('BUNDLE_COUNT_INVALID', 'A refresh overlay requires one to twenty evidence bundles.')
  }
  let approvedRecalibration: XiweiArtifactRef | undefined
  if (input.approvedRecalibration !== undefined) {
    const parsedRecalibration = xiweiApprovedRecalibrationArtifactRefSchema.safeParse(input.approvedRecalibration)
    if (!parsedRecalibration.success) {
      return stopped(
        'RECALIBRATION_REFERENCE_INVALID',
        'The approved recalibration reference failed strict validation.',
      )
    }
    approvedRecalibration = parsedRecalibration.data
  }

  const pairs: ValidatedBundlePair[] = []
  for (const raw of input.bundles) {
    const pair = validateSourceBundlePair(raw?.bundle, raw?.sourceBundle)
    if (!('bundle' in pair)) return pair
    pairs.push(pair)
  }

  const { tenantId, productId } = pairs[0]!.bundle
  if (pairs.some((pair) => pair.bundle.tenantId !== tenantId || pair.bundle.productId !== productId)) {
    return stopped('BUNDLE_SCOPE_MISMATCH', 'Every refresh evidence bundle must share one tenant and product.')
  }

  const predecessorProblem = validatePredecessor(input.predecessor, tenantId, productId)
  if (predecessorProblem) {
    return stopped(predecessorProblem, 'The declared predecessor does not match the exact predecessor identity and fingerprints.')
  }

  const seenArtifactIds = new Set<string>()
  for (const pair of pairs) {
    if (seenArtifactIds.has(pair.sourceBundle.artifactId)) {
      return stopped('DUPLICATE_SOURCE_BUNDLE', 'Duplicate source artifact identities are not valid refresh inputs.')
    }
    seenArtifactIds.add(pair.sourceBundle.artifactId)
  }
  // Input order never establishes precedence: canonical sort by exact source artifact identity.
  const sorted = [...pairs].sort((left, right) =>
    left.sourceBundle.artifactId.localeCompare(right.sourceBundle.artifactId)
    || left.sourceBundle.version.localeCompare(right.sourceBundle.version)
    || left.sourceBundle.fingerprint.localeCompare(right.sourceBundle.fingerprint))

  const effectiveAtMs = validateEffectiveAt(input.effectiveAt, sorted.map((pair) => pair.bundle))
  if (typeof effectiveAtMs !== 'number') return effectiveAtMs

  // Repeated evidence identities are allowed only with identical normalized content.
  const evidenceByIdentity = new Map<string, { canonical: string; ref: AgentEvidenceRef }>()
  for (const pair of sorted) {
    for (const ref of pair.bundle.evidenceRefs) {
      const canonical = canonicalJson(ref)
      const existing = evidenceByIdentity.get(ref.id)
      if (existing && existing.canonical !== canonical) {
        return stopped(
          'CONFLICTING_DUPLICATE_EVIDENCE',
          'Two bundles carry conflicting content under one evidence identity.',
        )
      }
      if (!existing) evidenceByIdentity.set(ref.id, { canonical, ref })
    }
  }
  const mergedEvidenceRefs = [...evidenceByIdentity.values()].map((entry) => entry.ref)
    .sort((left, right) => left.id.localeCompare(right.id))

  const mappedEvidence = mapEvidenceDescriptors(mergedEvidenceRefs)
  if (!Array.isArray(mappedEvidence)) return mappedEvidence
  const descriptorById = new Map<string, ProductQualificationEvidenceDescriptor>()
  for (const descriptor of input.predecessor.evidence) descriptorById.set(descriptor.id, descriptor)
  for (const descriptor of mappedEvidence) {
    const existing = descriptorById.get(descriptor.id)
    if (existing && existing.referenceKind !== descriptor.referenceKind) {
      return stopped(
        'CONFLICTING_DUPLICATE_EVIDENCE',
        'The predecessor and a bundle disagree on one evidence identity.',
      )
    }
    if (!existing) descriptorById.set(descriptor.id, descriptor)
  }
  const evidence = [...descriptorById.values()].sort((left, right) => left.id.localeCompare(right.id))

  const predecessorFacts = predecessorFactsAt(input.predecessor.profile, effectiveAtMs)
  const bundleFacts = sorted.map((pair) =>
    factsAtEffectiveAt(pair.bundle.facts, pair.bundle.evidenceRefs, effectiveAtMs))

  const mergedFacts = {} as Record<XiweiProductCriterion, Fact>
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    const candidates = [predecessorFacts[criterion], ...bundleFacts.map((facts) => facts[criterion])]
      .filter((fact) => fact.state !== 'UNKNOWN') as Fact[]
    mergedFacts[criterion] = candidates.length === 0
      ? structuredClone(predecessorFacts[criterion])
      : mergeCriterionFacts(criterion, candidates)
  }

  const extraReasons: string[] = []
  for (const [target, exclusion] of TARGET_EXCLUSION_PAIRS) {
    const targetFact = mergedFacts[target]
    const exclusionFact = mergedFacts[exclusion]
    if (!Array.isArray(targetFact.value) || !Array.isArray(exclusionFact.value)) continue
    if ((targetFact.state !== 'OBSERVED' && targetFact.state !== 'INFERRED')
      || (exclusionFact.state !== 'OBSERVED' && exclusionFact.state !== 'INFERRED')) continue
    const excluded = new Set(exclusionFact.value as string[])
    if ((targetFact.value as string[]).some((entry) => excluded.has(entry))) {
      extraReasons.push(`TARGET_EXCLUSION_OVERLAP:${target}`)
    }
  }
  for (const criterion of HARD_EXCLUSION_CRITERIA) {
    const previous = input.predecessor.profile
    const previousFact = factFor(previous, criterion)
    const merged = mergedFacts[criterion]
    const wasActiveExclusion = (previousFact.state === 'OBSERVED' || previousFact.state === 'INFERRED')
      && Array.isArray(previousFact.value)
      && previousFact.value.length > 0
    const stillActive = (merged.state === 'OBSERVED' || merged.state === 'INFERRED')
      && Array.isArray(merged.value)
      && (previousFact.value as unknown[]).every((entry) => (merged.value as unknown[]).includes(entry))
    if (wasActiveExclusion && !stillActive) extraReasons.push(`HARD_EXCLUSION_WEAKENED:${criterion}`)
  }
  if (approvedRecalibration) extraReasons.push('RECALIBRATION_CONTENT_UNAVAILABLE')

  const draftEvidenceRefs = uniqueSorted([
    ...input.predecessor.profile.evidenceRefs,
    ...mergedEvidenceRefs.map((ref) => ref.id),
  ])
  const unstructuredEvidenceRefs = uniqueSorted([
    ...input.predecessor.profile.unstructuredEvidenceRefs,
    ...sorted.flatMap((pair) => pair.bundle.unstructuredEvidenceRefs),
  ])
  const warnings = uniqueSorted(sorted.flatMap((pair) => pair.bundle.warnings))

  return evaluateAssembly({
    tenantId,
    productId,
    targetProfileVersion,
    effectiveAt: input.effectiveAt,
    reviewPolicy: parsedPolicy.data,
    facts: mergedFacts as unknown as XiweiProductFacts,
    evidence,
    draftEvidenceRefs,
    unstructuredEvidenceRefs,
    warnings,
    extraReasons,
    lineage: {
      operation: 'refresh-product-profile',
      predecessor: input.predecessor.ref,
      sourceBundles: sorted.map((pair) => pair.sourceBundle),
      ...(approvedRecalibration ? { approvedRecalibration } : {}),
    },
  })
}

/**
 * Re-evaluates predecessor fact freshness at the refresh effective time. Only
 * fact-level expiry is available for a committed profile; evidence-level
 * freshness was already folded into the fact when the predecessor was built.
 */
function predecessorFactsAt(
  profile: ProductQualificationProfile,
  effectiveAtMs: number,
): Record<XiweiProductCriterion, Fact> {
  const facts = {} as Record<XiweiProductCriterion, Fact>
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    const fact = structuredClone(factFor(profile, criterion))
    const carriesExpiry = (fact.state === 'OBSERVED' || fact.state === 'INFERRED' || fact.state === 'NOT_APPLICABLE')
      && fact.expiresAt !== undefined
      && Date.parse(fact.expiresAt) <= effectiveAtMs
    if (carriesExpiry) {
      facts[criterion] = {
        state: 'STALE',
        evidenceRefs: fact.state === 'INFERRED'
          ? [...(fact.derivation?.inputEvidenceRefs ?? [])]
          : [...fact.evidenceRefs],
        reason: 'Every required fact source expired before the profile effective time.',
        expiresAt: fact.expiresAt!,
      }
    } else {
      facts[criterion] = fact
    }
  }
  return facts
}

function mergeCriterionFacts(criterion: XiweiProductCriterion, candidates: Fact[]): Fact {
  const contradicted = candidates.filter((fact) => fact.state === 'CONTRADICTED')
  if (contradicted.length > 0) {
    const others = candidates.filter((fact) => fact.state !== 'CONTRADICTED')
    return {
      state: 'CONTRADICTED',
      evidenceRefs: uniqueSorted(contradicted.flatMap((fact) => fact.evidenceRefs)),
      reason: joinReasons(contradicted.map((fact) => fact.reason)),
      contradiction: {
        evidenceRefs: uniqueSorted([
          ...contradicted.flatMap((fact) => fact.contradiction?.evidenceRefs ?? []),
          ...others.flatMap(allFactEvidence),
        ]),
        reason: joinReasons(contradicted.map((fact) => fact.contradiction?.reason ?? fact.reason)),
      },
    }
  }

  const stale = candidates.filter((fact) => fact.state === 'STALE')
  const active = candidates.filter((fact) => fact.state !== 'STALE')
  if (active.length === 0) {
    // Stale new evidence can never replace an active predecessor; only when no
    // active candidate remains does the merged fact become stale, conservatively
    // carrying the latest expiry at which the last source lapsed.
    const expiries = stale.map((fact) => fact.expiresAt).filter((value): value is string => value !== undefined)
      .sort((left, right) => Date.parse(right) - Date.parse(left))
    return {
      state: 'STALE',
      evidenceRefs: uniqueSorted(stale.flatMap((fact) => fact.evidenceRefs)),
      reason: 'Every cited source expired before the profile effective time.',
      ...(expiries[0] ? { expiresAt: expiries[0] } : {}),
    }
  }

  const notApplicable = active.filter((fact) => fact.state === 'NOT_APPLICABLE')
  const valued = active.filter((fact) => fact.state === 'OBSERVED' || fact.state === 'INFERRED')
  if (notApplicable.length > 0) {
    if (valued.length > 0) {
      return {
        state: 'CONTRADICTED',
        evidenceRefs: uniqueSorted(valued.flatMap(allFactEvidence)),
        reason: 'A cited NOT_APPLICABLE assertion conflicts with cited values.',
        contradiction: {
          evidenceRefs: uniqueSorted(notApplicable.flatMap(allFactEvidence)),
          reason: 'A cited NOT_APPLICABLE assertion conflicts with cited values.',
        },
      }
    }
    return {
      state: 'NOT_APPLICABLE',
      evidenceRefs: uniqueSorted(notApplicable.flatMap((fact) => fact.evidenceRefs)),
      reason: joinReasons(notApplicable.map((fact) => fact.reason)),
      ...mergeConfidence(notApplicable),
      ...mergeTemporalBounds(notApplicable),
    }
  }

  const mergeClass = MERGE_CLASS[criterion]
  const valueMerge = mergeValues(mergeClass, valued)
  if (!valueMerge.compatible) {
    const groups = valueGroups(valued)
    const [first, ...rest] = groups
    return {
      state: 'CONTRADICTED',
      evidenceRefs: uniqueSorted(first!.flatMap(allFactEvidence)),
      reason: 'Cited observations assert conflicting values.',
      contradiction: {
        evidenceRefs: uniqueSorted(rest.flatMap((group) => group.flatMap(allFactEvidence))),
        reason: 'Cited observations assert conflicting values.',
      },
    }
  }

  const observed = valued.filter((fact) => fact.state === 'OBSERVED')
  const inferred = valued.filter((fact) => fact.state === 'INFERRED')
  if (observed.length > 0) {
    // Compatible OBSERVED wins over INFERRED; the inference inputs remain cited
    // as supporting evidence while the derivation itself cannot attach.
    return {
      state: 'OBSERVED',
      value: valueMerge.value,
      evidenceRefs: uniqueSorted(valued.flatMap(allFactEvidence)),
      reason: joinReasons(valued.map((fact) => fact.reason)),
      ...mergeConfidence(valued),
      ...mergeTemporalBounds(valued),
    } as Fact
  }
  const ruleIds = uniqueSorted(inferred.map((fact) => fact.derivation?.ruleId ?? ''))
  if (ruleIds.length > 1) {
    // One fact cannot preserve two distinct derivations; fail closed to review
    // through an explicit contradiction of the competing derivations.
    const [firstRule, ...restRules] = ruleIds
    const sideFor = (ruleId: string) =>
      inferred.filter((fact) => fact.derivation?.ruleId === ruleId).flatMap(allFactEvidence)
    return {
      state: 'CONTRADICTED',
      evidenceRefs: uniqueSorted(sideFor(firstRule!)),
      reason: 'Multiple deterministic derivations claim this criterion.',
      contradiction: {
        evidenceRefs: uniqueSorted(restRules.flatMap(sideFor)),
        reason: 'Multiple deterministic derivations claim this criterion.',
      },
    }
  }
  return {
    state: 'INFERRED',
    value: valueMerge.value,
    evidenceRefs: [],
    reason: joinReasons(inferred.map((fact) => fact.reason)),
    derivation: {
      ruleId: ruleIds[0]!,
      inputEvidenceRefs: uniqueSorted(inferred.flatMap((fact) => fact.derivation?.inputEvidenceRefs ?? [])),
    },
    ...mergeConfidence(inferred),
    ...mergeTemporalBounds(inferred),
  } as Fact
}

function mergeValues(
  mergeClass: MergeClass,
  valued: Fact[],
): { compatible: true; value: unknown } | { compatible: false } {
  if (mergeClass === 'stringList') {
    return {
      compatible: true,
      value: canonicalizeProfileStringList(valued.flatMap((fact) => fact.value as string[])),
    }
  }
  if (mergeClass === 'specifications') {
    const byKeyUnit = new Map<string, { key: string; unit?: string; values: Map<string, string> }>()
    for (const fact of valued) {
      for (const item of fact.value as Array<{ key: string; value: string; unit?: string }>) {
        const key = canonicalizeProfileString(item.key)
        const unit = item.unit === undefined ? undefined : canonicalizeProfileString(item.unit)
        const mapKey = `${key}\u0000${unit ?? ''}`
        const entry = byKeyUnit.get(mapKey) ?? { key, ...(unit === undefined ? {} : { unit }), values: new Map() }
        entry.values.set(canonicalizeProfileString(item.value), canonicalizeProfileString(item.value))
        byKeyUnit.set(mapKey, entry)
      }
    }
    const entries = [...byKeyUnit.values()]
    if (entries.some((entry) => entry.values.size > 1)) return { compatible: false }
    const value = entries
      .map((entry) => ({
        key: entry.key,
        value: [...entry.values.keys()][0]!,
        ...(entry.unit === undefined ? {} : { unit: entry.unit }),
      }))
      .sort((left, right) => left.key.localeCompare(right.key)
        || left.value.localeCompare(right.value)
        || (left.unit ?? '').localeCompare(right.unit ?? ''))
    return { compatible: true, value }
  }
  const distinct = new Map<string, unknown>()
  for (const fact of valued) distinct.set(canonicalJson(fact.value), fact.value)
  if (distinct.size > 1) return { compatible: false }
  return { compatible: true, value: [...distinct.values()][0] }
}

function valueGroups(valued: Fact[]): Fact[][] {
  const groups = new Map<string, Fact[]>()
  for (const fact of valued) {
    const key = canonicalJson(fact.value)
    groups.set(key, [...(groups.get(key) ?? []), fact])
  }
  return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, facts]) => facts)
}

function allFactEvidence(fact: Fact): string[] {
  return [...fact.evidenceRefs, ...(fact.derivation?.inputEvidenceRefs ?? [])]
}

function joinReasons(reasons: string[]): string {
  return uniqueSorted(reasons).join(' | ')
}

function mergeConfidence(facts: Fact[]): { confidence?: number } {
  const confidences = facts.map((fact) => fact.confidence).filter((value): value is number => value !== undefined)
  // Conservative: the merged claim is only as strong as its weakest support.
  return confidences.length > 0 ? { confidence: Math.min(...confidences) } : {}
}

function mergeTemporalBounds(facts: Fact[]): { observedAt?: string; expiresAt?: string } {
  const observed = facts.map((fact) => fact.observedAt).filter((value): value is string => value !== undefined)
    .sort((left, right) => Date.parse(right) - Date.parse(left))
  const expiries = facts.map((fact) => fact.expiresAt).filter((value): value is string => value !== undefined)
    .sort((left, right) => Date.parse(left) - Date.parse(right))
  // Conservative: latest observation, earliest expiry.
  return {
    ...(observed[0] ? { observedAt: observed[0] } : {}),
    ...(expiries[0] ? { expiresAt: expiries[0] } : {}),
  }
}

export interface XiweiProfileDiffPredecessor {
  ref: XiweiProfileVersionRef
  profile: ProductQualificationProfile
  evidence: ProductQualificationEvidenceDescriptor[]
}

export function diffXiweiProfiles(
  previous: XiweiProfileDiffPredecessor,
  next: { profile: ProductQualificationProfileDraft },
): XiweiProfileDiff {
  if (validatePredecessor(
    previous,
    previous.profile.tenantId,
    previous.profile.productId,
  )) {
    throw new Error('XIWEI_DIFF_PREDECESSOR_MISMATCH')
  }
  const previousProfile = createProductQualificationProfile(previous.profile)
  const nextProfile = createProductQualificationProfile(next.profile)
  if (previousProfile.tenantId !== nextProfile.tenantId || previousProfile.productId !== nextProfile.productId) {
    throw new Error('XIWEI_DIFF_SCOPE_MISMATCH')
  }

  const entries = [...XIWEI_PRODUCT_CRITERIA]
    .sort((left, right) => left.localeCompare(right))
    .map((criterion) => {
      const previousFact = factFor(previousProfile, criterion)
      const nextFact = factFor(nextProfile, criterion)
      const change = classifyChange(previousFact, nextFact)
      return {
        criterion,
        change,
        previous: previousFact,
        next: nextFact,
        summary: `${criterion}: ${previousFact.state} -> ${nextFact.state} (${change})`,
      }
    })
  return xiweiProfileDiffSchema.parse({
    predecessor: previous.ref,
    targetProfileVersion: nextProfile.profileVersion,
    entries,
  })
}

function classifyChange(
  previous: QualificationFact<unknown>,
  next: QualificationFact<unknown>,
): XiweiProfileDiff['entries'][number]['change'] {
  if (canonicalJson(previous) === canonicalJson(next)) return 'UNCHANGED'
  if (next.state === 'CONTRADICTED' && previous.state !== 'CONTRADICTED') return 'CONTRADICTED'
  if (next.state === 'STALE' && previous.state !== 'STALE') return 'STALE'
  if (previous.state === 'UNKNOWN' && next.state !== 'UNKNOWN') return 'ADDED'
  if (previous.state !== 'UNKNOWN' && next.state === 'UNKNOWN') return 'REMOVED'
  return 'CHANGED'
}

type FactGroups = Record<string, Record<string, QualificationFact<unknown>>>

function factFor(
  profile: ProductQualificationProfileDraft,
  criterion: XiweiProductCriterion,
): QualificationFact<unknown> {
  const [group = '', field = ''] = criterion.split('.')
  const groups = profile as unknown as FactGroups
  const fact = groups[group]?.[field]
  if (!fact) throw new Error(`XIWEI_INTERNAL_MISSING_FACT:${criterion}`)
  return fact
}

function validatePredecessor(
  predecessor: XiweiProfilePredecessor,
  tenantId: string,
  productId: string,
): 'PREDECESSOR_MISSING' | 'PREDECESSOR_CHANGED' | undefined {
  if (!predecessor.profile) return 'PREDECESSOR_MISSING'
  if (predecessor.profile.tenantId !== tenantId || predecessor.profile.productId !== productId) {
    return 'PREDECESSOR_CHANGED'
  }
  if (!Array.isArray(predecessor.evidence)
    || predecessor.evidence.some((descriptor) => descriptor.tenantId !== tenantId)) {
    return 'PREDECESSOR_CHANGED'
  }
  try {
    const rebuilt = createProductQualificationProfile(predecessor.profile)
    if (rebuilt.profileFingerprint !== predecessor.ref.profileFingerprint
      || rebuilt.profileVersion !== predecessor.ref.profileVersion) {
      return 'PREDECESSOR_CHANGED'
    }
    const semantic = computeProductQualificationProfileSemanticFingerprint(predecessor.profile, predecessor.evidence)
    if (semantic !== predecessor.ref.semanticFingerprint) return 'PREDECESSOR_CHANGED'
  } catch {
    return 'PREDECESSOR_CHANGED'
  }
  return undefined
}

function factsAtEffectiveAt(
  facts: XiweiProductFacts,
  evidenceRefs: Array<{ id: string; expiresAt?: string | undefined }>,
  effectiveAtMs: number,
): XiweiProductFacts {
  const evidenceById = new Map(evidenceRefs.map((ref) => [ref.id, ref]))
  const adjusted = structuredClone(facts)
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    const fact = adjusted[criterion]
    if (fact.state !== 'OBSERVED' && fact.state !== 'NOT_APPLICABLE' && fact.state !== 'INFERRED') continue
    const requiredRefs = fact.state === 'INFERRED'
      ? fact.derivation?.inputEvidenceRefs ?? []
      : fact.evidenceRefs
    const expired = requiredRefs
      .map((id) => evidenceById.get(id))
      .filter((ref): ref is { id: string; expiresAt: string } => ref?.expiresAt !== undefined)
      .filter((ref) => Date.parse(ref.expiresAt) <= effectiveAtMs)
    const factExpiresAt = fact.expiresAt && Date.parse(fact.expiresAt) <= effectiveAtMs
      ? fact.expiresAt
      : undefined
    const allRequiredExpired = requiredRefs.length > 0
      && requiredRefs.every((id) => {
        const expiresAt = evidenceById.get(id)?.expiresAt
        return expiresAt !== undefined && Date.parse(expiresAt) <= effectiveAtMs
      })
    const inferredDependencyExpired = fact.state === 'INFERRED' && expired.length > 0
    if (!factExpiresAt && !allRequiredExpired && !inferredDependencyExpired) continue
    const expiries = [
      ...(factExpiresAt ? [factExpiresAt] : []),
      ...expired.map((ref) => ref.expiresAt),
    ].sort((left, right) => Date.parse(right) - Date.parse(left))
    adjusted[criterion] = {
      state: 'STALE',
      evidenceRefs: requiredRefs,
      reason: 'Every required fact source or a required derivation input expired before the profile effective time.',
      expiresAt: expiries[0]!,
    } as XiweiProductFacts[typeof criterion]
  }
  return adjusted
}

function draftFromFacts(
  facts: XiweiProductFacts,
  tenantId: string,
  productId: string,
  profileVersion: string,
  bundle: { evidenceRefs: Array<{ id: string }>; unstructuredEvidenceRefs: string[] },
): ProductQualificationProfileDraft {
  const groups: FactGroups = {
    identity: {},
    capabilities: {},
    commercial: {},
    markets: {},
    buyerTargeting: {},
    disqualifiers: {},
  }
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    const [group = '', field = ''] = criterion.split('.')
    const bucket = groups[group]
    if (!bucket) throw new Error(`XIWEI_INTERNAL_UNKNOWN_GROUP:${criterion}`)
    bucket[field] = facts[criterion] as QualificationFact<unknown>
  }
  return {
    tenantId,
    productId,
    profileVersion,
    identity: groups.identity,
    capabilities: groups.capabilities,
    commercial: groups.commercial,
    markets: groups.markets,
    buyerTargeting: groups.buyerTargeting,
    disqualifiers: groups.disqualifiers,
    evidenceRefs: bundle.evidenceRefs.map((ref) => ref.id),
    unstructuredEvidenceRefs: bundle.unstructuredEvidenceRefs,
  } as unknown as ProductQualificationProfileDraft
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
