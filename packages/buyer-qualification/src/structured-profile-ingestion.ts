import {
  buildProductQualificationProfileVersion,
  type ProductQualificationEvidenceDescriptor,
  type ProductQualificationProfileDraft,
  type QualificationFact,
} from './product-qualification-profile.js'

export interface StructuredProductQualificationProfileIngestionInput {
  profile: ProductQualificationProfileDraft
  evidence: ProductQualificationEvidenceDescriptor[]
  effectiveAt: string
}

export interface PreparedStructuredProductQualificationProfileIngestion {
  draft: ProductQualificationProfileDraft
  evidence: ProductQualificationEvidenceDescriptor[]
  effectiveAt: string
  semanticFingerprint: string
}

export function prepareStructuredProductQualificationProfileIngestion(
  input: StructuredProductQualificationProfileIngestionInput,
): PreparedStructuredProductQualificationProfileIngestion {
  validateExplicitAuthoringSemantics(input.profile)
  const built = buildProductQualificationProfileVersion({
    draft: input.profile,
    effectiveAt: input.effectiveAt,
    evidence: input.evidence,
  })
  const draft = structuredClone(built.profile)
  delete (draft as { profileFingerprint?: string }).profileFingerprint
  return {
    draft,
    evidence: built.evidence,
    effectiveAt: built.effectiveAt,
    semanticFingerprint: built.semanticFingerprint,
  }
}

function validateExplicitAuthoringSemantics(profile: ProductQualificationProfileDraft): void {
  const unstructured = new Set(profile.unstructuredEvidenceRefs)
  for (const [criterion, fact] of profileFacts(profile)) {
    const structuredRefs = [
      ...fact.evidenceRefs,
      ...(fact.derivation?.inputEvidenceRefs ?? []),
      ...(fact.contradiction?.evidenceRefs ?? []),
    ]
    const unstructuredFactRef = structuredRefs.find((reference) => unstructured.has(reference))
    if (unstructuredFactRef) {
      throw new Error(`STRUCTURED_PROFILE_UNSTRUCTURED_EVIDENCE_USED_AS_FACT:${unstructuredFactRef}`)
    }
    validateFact(criterion, fact)
  }
}

function validateFact(criterion: string, fact: QualificationFact<unknown>): void {
  if (fact.state === 'OBSERVED') {
    if (fact.value === undefined) fail('STRUCTURED_PROFILE_OBSERVED_VALUE_REQUIRED', criterion)
    if (fact.evidenceRefs.length === 0) fail('STRUCTURED_PROFILE_OBSERVED_EVIDENCE_REQUIRED', criterion)
    if (fact.derivation) fail('STRUCTURED_PROFILE_OBSERVED_DERIVATION_FORBIDDEN', criterion)
    return
  }
  if (fact.state === 'INFERRED') {
    if (fact.value === undefined) fail('STRUCTURED_PROFILE_INFERRED_VALUE_REQUIRED', criterion)
    if (!fact.derivation?.ruleId.trim() || fact.derivation.inputEvidenceRefs.length === 0) {
      fail('STRUCTURED_PROFILE_INFERRED_DERIVATION_REQUIRED', criterion)
    }
    return
  }
  if (fact.state === 'UNKNOWN') {
    if (fact.value !== undefined) fail('STRUCTURED_PROFILE_UNKNOWN_MUST_NOT_HAVE_VALUE', criterion)
    if (fact.evidenceRefs.length > 0) fail('STRUCTURED_PROFILE_UNKNOWN_MUST_NOT_HAVE_SUPPORTING_EVIDENCE', criterion)
    if (fact.derivation || fact.contradiction || fact.confidence !== undefined
      || fact.observedAt !== undefined || fact.expiresAt !== undefined) {
      fail('STRUCTURED_PROFILE_UNKNOWN_METADATA_FORBIDDEN', criterion)
    }
    return
  }
  if (fact.state === 'CONTRADICTED') {
    const contradictionRefs = fact.contradiction?.evidenceRefs ?? []
    if (!fact.contradiction?.reason.trim() || fact.evidenceRefs.length === 0 || contradictionRefs.length === 0
      || new Set([...fact.evidenceRefs, ...contradictionRefs]).size < 2) {
      fail('STRUCTURED_PROFILE_CONTRADICTION_REQUIRED', criterion)
    }
    return
  }
  if (fact.state === 'STALE') {
    if (!fact.expiresAt || fact.evidenceRefs.length === 0) fail('STRUCTURED_PROFILE_STALE_EXPIRY_REQUIRED', criterion)
    return
  }
  if (fact.state === 'NOT_APPLICABLE') {
    // Compatible extension: value, derivation, and contradiction remain forbidden.
    // Legacy facts carry an empty evidence list and stay readable; cited
    // (Xiwei-produced) facts may carry their evidence closure, confidence, and
    // freshness timestamps, but only together with non-empty cited evidence.
    if (fact.value !== undefined || fact.derivation || fact.contradiction) {
      fail('STRUCTURED_PROFILE_NOT_APPLICABLE_METADATA_FORBIDDEN', criterion)
    }
    if (fact.evidenceRefs.length === 0
      && (fact.confidence !== undefined || fact.observedAt !== undefined || fact.expiresAt !== undefined)) {
      fail('STRUCTURED_PROFILE_NOT_APPLICABLE_METADATA_FORBIDDEN', criterion)
    }
  }
}

function profileFacts(profile: ProductQualificationProfileDraft): Array<[string, QualificationFact<unknown>]> {
  return [
    ...factEntries('identity', profile.identity),
    ...factEntries('capabilities', profile.capabilities),
    ...factEntries('commercial', profile.commercial),
    ...factEntries('markets', profile.markets),
    ...factEntries('buyerTargeting', profile.buyerTargeting),
    ...factEntries('disqualifiers', profile.disqualifiers),
  ]
}

function factEntries(prefix: string, facts: Record<string, QualificationFact<unknown>>): Array<[string, QualificationFact<unknown>]> {
  return Object.entries(facts).map(([key, fact]) => [`${prefix}.${key}`, fact])
}

function fail(code: string, criterion: string): never {
  throw new Error(`${code}:${criterion}`)
}
