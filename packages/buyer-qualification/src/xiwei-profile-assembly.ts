import { createHash } from 'node:crypto'

import {
  XIWEI_PRODUCT_CRITERIA,
  xiweiEvidenceBundleFingerprintInput,
  xiweiEvidenceBundleArtifactRefSchema,
  xiweiProductEvidenceBundleSchema,
  xiweiProfileDiffSchema,
  xiweiProfileProposalSchema,
  xiweiReviewPolicySchema,
  type XiweiArtifactRef,
  type XiweiProductCriterion,
  type XiweiProductFacts,
  type XiweiProfileDiff,
  type XiweiProfileProposal,
  type XiweiProfileVersionRef,
} from '@aivoya/contracts'

import {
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
  predecessor?: XiweiProfilePredecessor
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

export function assembleXiweiProfile(input: XiweiProfileAssemblyInput): XiweiProfileAssemblyDecision {
  const targetProfileVersion = input.targetProfileVersion.trim()
  if (targetProfileVersion.length === 0 || targetProfileVersion.length > 128) {
    return {
      status: 'STOPPED',
      reasonCode: 'TARGET_VERSION_INVALID',
      summary: 'The target profile version is not an opaque trimmed string of 1-128 characters.',
    }
  }
  const parsedBundle = xiweiProductEvidenceBundleSchema.safeParse(input.bundle)
  if (!parsedBundle.success) {
    return {
      status: 'STOPPED',
      reasonCode: 'BUNDLE_INVALID',
      summary: 'The evidence bundle failed strict validation and cannot ground a profile.',
    }
  }
  const bundle = parsedBundle.data
  const parsedPolicy = xiweiReviewPolicySchema.safeParse(input.reviewPolicy)
  if (!parsedPolicy.success) {
    return {
      status: 'STOPPED',
      reasonCode: 'REVIEW_POLICY_INVALID',
      summary: 'The review policy is not a registered Xiwei policy.',
    }
  }
  const parsedSourceBundle = xiweiEvidenceBundleArtifactRefSchema.safeParse(input.sourceBundle)
  if (!parsedSourceBundle.success) {
    return {
      status: 'STOPPED',
      reasonCode: 'BUNDLE_REFERENCE_INVALID',
      summary: 'The source bundle reference failed strict validation.',
    }
  }
  const computedBundleFingerprint = createHash('sha256')
    .update(xiweiEvidenceBundleFingerprintInput(bundle))
    .digest('hex')
  if (computedBundleFingerprint !== bundle.fingerprint) {
    return {
      status: 'STOPPED',
      reasonCode: 'BUNDLE_FINGERPRINT_MISMATCH',
      summary: 'The evidence bundle content does not match its declared fingerprint.',
    }
  }
  if (parsedSourceBundle.data.version !== bundle.bundleVersion
    || parsedSourceBundle.data.fingerprint !== bundle.fingerprint) {
    return {
      status: 'STOPPED',
      reasonCode: 'BUNDLE_REFERENCE_MISMATCH',
      summary: 'The source artifact reference does not bind the supplied evidence bundle.',
    }
  }
  const effectiveAtMs = Date.parse(input.effectiveAt)
  if (!RFC3339_MS_PATTERN.test(input.effectiveAt)
    || !Number.isFinite(effectiveAtMs)
    || Date.parse(bundle.capturedAt) > effectiveAtMs
    || bundle.evidenceRefs.some((ref) =>
      Date.parse(ref.capturedAt) > effectiveAtMs
      || (ref.observedAt !== undefined && Date.parse(ref.observedAt) > effectiveAtMs))) {
    return {
      status: 'STOPPED',
      reasonCode: 'EFFECTIVE_AT_INVALID',
      summary: 'The effective time is invalid or predates its supporting evidence.',
    }
  }

  if (input.predecessor) {
    const predecessorProblem = validatePredecessor(input.predecessor, bundle.tenantId, bundle.productId)
    if (predecessorProblem) {
      return { status: 'STOPPED', reasonCode: predecessorProblem, summary: 'The declared predecessor does not match the exact predecessor identity and fingerprints.' }
    }
  }

  const effectiveFacts = factsAtEffectiveAt(bundle.facts, bundle.evidenceRefs, effectiveAtMs)
  const draft = draftFromFacts(effectiveFacts, bundle.tenantId, bundle.productId, targetProfileVersion, bundle)
  const unsupportedEvidence = bundle.evidenceRefs.find((ref) =>
    !(ref.referenceKind in REFERENCE_KIND_BY_AGENT_KIND))
  if (unsupportedEvidence) {
    return {
      status: 'STOPPED',
      reasonCode: 'EVIDENCE_KIND_UNSUPPORTED',
      summary: `The profile store cannot preserve evidence reference kind ${unsupportedEvidence.referenceKind}.`,
    }
  }
  const evidence = bundle.evidenceRefs.map((ref) => ({
    id: ref.id,
    tenantId: ref.tenantId,
    referenceKind: REFERENCE_KIND_BY_AGENT_KIND[
      ref.referenceKind as keyof typeof REFERENCE_KIND_BY_AGENT_KIND
    ],
  }))
  if (evidence.length === 0) {
    return {
      status: 'STOPPED',
      reasonCode: 'INSUFFICIENT_EVIDENCE',
      summary: 'A profile proposal or commit requires at least one closed evidence descriptor.',
    }
  }

  const reasons: string[] = []
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    if (effectiveFacts[criterion].state === 'CONTRADICTED') reasons.push(`CONTRADICTION_PRESENT:${criterion}`)
  }
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    if (CRITICAL_GROUPS.has(criterion.split('.')[0] ?? '') && effectiveFacts[criterion].state === 'STALE') {
      reasons.push(`STALE_CRITICAL_FACT:${criterion}`)
    }
  }
  if (effectiveFacts['identity.canonicalName'].state !== 'OBSERVED') reasons.push('CANONICAL_NAME_NOT_OBSERVED')

  let prepared: ReturnType<typeof prepareStructuredProductQualificationProfileIngestion> | undefined
  try {
    prepared = prepareStructuredProductQualificationProfileIngestion({
      profile: draft,
      evidence,
      effectiveAt: input.effectiveAt,
    })
  } catch (error) {
    reasons.push(`INGESTION_INVALID:${error instanceof Error ? error.message : 'unknown'}`)
  }

  if (parsedPolicy.data === 'PROPOSE_ONLY') reasons.push('REVIEW_POLICY_PROPOSE_ONLY')

  if (reasons.length > 0) {
    const proposal = xiweiProfileProposalSchema.parse({
      targetProfileVersion,
      effectiveAt: input.effectiveAt,
      draft: (prepared?.draft ?? draft) as unknown as XiweiProfileProposal['draft'],
      evidenceDescriptors: prepared?.evidence ?? evidence,
      reviewReasons: reasons,
      sourceBundle: parsedSourceBundle.data,
      ...(input.predecessor ? { predecessor: input.predecessor.ref } : {}),
    })
    return { status: 'REVIEW_REQUIRED', proposal, reasons }
  }

  return {
    status: 'COMMITTABLE',
    draft: prepared!.draft,
    evidence: prepared!.evidence,
    warnings: bundle.warnings,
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

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
