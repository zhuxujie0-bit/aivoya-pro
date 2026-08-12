import { describe, expect, it } from 'vitest'

import {
  COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS,
  competitiveDisplacementCriterionSchema,
  competitiveDisplacementFactSchema,
  competitiveDisplacementFindingSchema,
  competitiveDisplacementResultSchema,
  competitiveDisplacementStabilitySchema,
} from '../index.js'

const evidenceRefs = ['evidence-1']

const observedBooleanFact = {
  key: 'compliance-certification',
  kind: 'BOOLEAN' as const,
  state: 'OBSERVED' as const,
  value: true,
  evidenceRefs,
  reason: 'The current certification record confirms the capability.',
}

const observedSetFact = {
  key: 'supported-materials',
  kind: 'SET' as const,
  state: 'OBSERVED' as const,
  value: ['aluminum', 'stainless-steel'],
  evidenceRefs,
  reason: 'The capability matrix lists both materials.',
}

const observedRangeFact = {
  key: 'production-volume',
  kind: 'RANGE' as const,
  state: 'OBSERVED' as const,
  value: { lowerBound: 100, upperBound: 500 },
  unit: 'units-per-month',
  basis: 'audited-capacity-report-v1',
  evidenceRefs,
  reason: 'The audited capacity range covers the stated production volume.',
}

const observedNumberFact = {
  key: 'on-time-delivery-rate',
  kind: 'NUMBER' as const,
  state: 'OBSERVED' as const,
  value: 98,
  unit: 'percent',
  basis: 'delivery-performance-report-v1',
  evidenceRefs,
  reason: 'The measured delivery rate is stated in the performance report.',
}

const criterion = {
  key: 'production-volume-coverage',
  sellerFact: observedRangeFact,
  incumbentFact: { ...observedRangeFact, key: 'incumbent-production-volume' },
  rule: 'RANGE_COVERAGE' as const,
}

const stability = {
  factors: {
    incumbentDetected: { value: true, evidenceRefs, explanation: 'Current supplier evidence identifies an incumbent.' },
    incumbentEvidenceFresh: { value: true, evidenceRefs, explanation: 'The incumbent evidence is within the freshness window.' },
    incumbentSwitchingFriction: { value: true, evidenceRefs, explanation: 'The documented switching requirements create friction.' },
    incumbentRelationshipStrength: { value: true, evidenceRefs, explanation: 'The account evidence confirms an established relationship.' },
  },
  state: 'STABLE' as const,
  evidenceRefs,
  explanation: 'Every explicit stability factor is confirmed.',
}

describe('competitive displacement contracts', () => {
  it('accepts each typed fact kind with its required exact value shape', () => {
    const facts = [
      observedBooleanFact,
      observedNumberFact,
      observedSetFact,
      observedRangeFact,
    ].map((fact) => competitiveDisplacementFactSchema.parse(fact))

    expect(facts.map((fact) => fact.kind)).toEqual(['BOOLEAN', 'NUMBER', 'SET', 'RANGE'])
    expect(facts[3].value).toEqual({ lowerBound: 100, upperBound: 500 })
  })

  it('requires resolved facts to have values, numeric or range units, and deterministic state metadata', () => {
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      value: undefined,
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedNumberFact,
      unit: undefined,
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedNumberFact,
      basis: undefined,
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedRangeFact,
      basis: '',
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedRangeFact,
      value: { lowerBound: 500, upperBound: 100 },
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedNumberFact,
      state: 'INFERRED',
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      state: 'UNKNOWN',
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      state: 'CONTRADICTED',
      value: undefined,
      contradiction: undefined,
    }).success).toBe(false)
  })

  it('rejects duplicate or unordered set members', () => {
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedSetFact,
      value: ['aluminum', 'aluminum'],
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedSetFact,
      value: ['stainless-steel', 'aluminum'],
    }).success).toBe(false)
  })

  it('requires derivation and contradiction metadata only for their semantic states', () => {
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedNumberFact,
      state: 'INFERRED',
      derivation: { ruleId: 'derive-delivery-rate', inputEvidenceRefs: evidenceRefs },
    }).success).toBe(true)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      contradiction: { reason: 'Two current records disagree.', evidenceRefs: ['evidence-1', 'evidence-2'] },
    }).success).toBe(false)

    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      state: 'CONTRADICTED',
      value: undefined,
      contradiction: { reason: 'Two current records disagree.', evidenceRefs: ['evidence-1', 'evidence-2'] },
    }).success).toBe(true)
  })

  it('only binds compatible seller and incumbent fact kinds to each comparison rule', () => {
    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      sellerFact: observedBooleanFact,
      incumbentFact: { ...observedBooleanFact, key: 'incumbent-compliance-certification', value: false },
      rule: 'BOOLEAN_TRUE_IS_BETTER',
    }).success).toBe(true)

    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      sellerFact: observedSetFact,
      incumbentFact: { ...observedSetFact, key: 'incumbent-supported-materials', value: ['aluminum'] },
      rule: 'SET_COVERAGE',
    }).success).toBe(true)

    expect(competitiveDisplacementCriterionSchema.safeParse(criterion).success).toBe(true)

    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      rule: 'HIGHER_IS_BETTER',
    }).success).toBe(false)

    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      sellerFact: observedNumberFact,
      incumbentFact: { ...observedNumberFact, key: 'incumbent-on-time-delivery-rate', unit: 'basis-points' },
      rule: 'HIGHER_IS_BETTER',
    }).success).toBe(true)

    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      incumbentFact: { ...criterion.incumbentFact, unit: 'units-per-week' },
    }).success).toBe(true)

    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      incumbentFact: { ...criterion.incumbentFact, basis: 'uncertified-capacity-estimate-v1' },
    }).success).toBe(true)

    expect(competitiveDisplacementCriterionSchema.safeParse({
      ...criterion,
      incumbentFact: { ...criterion.incumbentFact, basis: criterion.sellerFact.basis },
    }).success).toBe(true)
  })

  it('requires evidence for confirmed findings and explicit metadata for gaps and constraints', () => {
    const confirmedFinding = {
      kind: 'ADVANTAGE' as const,
      criterionKey: criterion.key,
      rule: criterion.rule,
      sellerState: 'OBSERVED' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: { lowerBound: 0, upperBound: 600 },
      incumbentValue: observedRangeFact.value,
      evidenceRefs,
      explanation: 'The seller covers the required incumbent production range.',
    }

    expect(competitiveDisplacementFindingSchema.safeParse(confirmedFinding).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...confirmedFinding, evidenceRefs: [] }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...confirmedFinding, kind: 'GAP', evidenceRefs: [], gap: undefined }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...confirmedFinding,
      kind: 'GAP',
      evidenceRefs: [],
      sellerState: 'OBSERVED',
      incumbentState: 'UNKNOWN',
      incumbentValue: undefined,
      gap: { reason: 'The incumbent range is unresolved.', affectedSide: 'INCUMBENT' },
    }).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...confirmedFinding, kind: 'CONSTRAINT', constraint: undefined }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...confirmedFinding, sellerValue: true }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...confirmedFinding,
      rule: 'BOOLEAN_TRUE_IS_BETTER',
      sellerValue: observedRangeFact.value,
      incumbentValue: false,
    }).success).toBe(false)
  })

  it('requires confirmed finding kinds to match comparison outcomes', () => {
    const finding = (rule: 'BOOLEAN_TRUE_IS_BETTER' | 'HIGHER_IS_BETTER' | 'LOWER_IS_BETTER' | 'SET_COVERAGE' | 'RANGE_COVERAGE', sellerValue: unknown, incumbentValue: unknown, kind: 'ADVANTAGE' | 'DISADVANTAGE' | 'PARITY') => ({
      kind,
      criterionKey: `outcome-${rule}`,
      rule,
      sellerState: 'OBSERVED' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue,
      incumbentValue,
      evidenceRefs,
      explanation: 'The comparison outcome is explicitly supported by both values.',
    })

    expect(competitiveDisplacementFindingSchema.safeParse(finding('BOOLEAN_TRUE_IS_BETTER', true, false, 'ADVANTAGE')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('BOOLEAN_TRUE_IS_BETTER', true, true, 'PARITY')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('BOOLEAN_TRUE_IS_BETTER', false, true, 'ADVANTAGE')).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('HIGHER_IS_BETTER', 100, 90, 'ADVANTAGE')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('HIGHER_IS_BETTER', 100, 90, 'DISADVANTAGE')).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('LOWER_IS_BETTER', 10, 20, 'ADVANTAGE')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('SET_COVERAGE', ['aluminum', 'steel'], ['aluminum'], 'ADVANTAGE')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('SET_COVERAGE', ['aluminum'], ['aluminum'], 'PARITY')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('SET_COVERAGE', ['aluminum', 'steel'], ['aluminum'], 'PARITY')).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('RANGE_COVERAGE', { lowerBound: 0, upperBound: 100 }, { lowerBound: 20, upperBound: 80 }, 'ADVANTAGE')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('RANGE_COVERAGE', { lowerBound: 20, upperBound: 80 }, { lowerBound: 20, upperBound: 80 }, 'PARITY')).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse(finding('RANGE_COVERAGE', { lowerBound: 0, upperBound: 100 }, { lowerBound: 20, upperBound: 80 }, 'PARITY')).success).toBe(false)
  })

  it('allows only GAP findings to carry unresolved fact states', () => {
    const resolvedFinding = {
      kind: 'PARITY' as const,
      criterionKey: 'production-volume-coverage',
      rule: 'RANGE_COVERAGE' as const,
      sellerState: 'UNKNOWN' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: undefined,
      incumbentValue: observedRangeFact.value,
      evidenceRefs,
      explanation: 'The seller range is unresolved.',
    }

    expect(competitiveDisplacementFindingSchema.safeParse(resolvedFinding).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'ADVANTAGE',
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'DISADVANTAGE',
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      gap: { reason: 'The seller range is unresolved.', affectedSide: 'SELLER' },
    }).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      sellerState: 'OBSERVED',
      sellerValue: observedRangeFact.value,
      incumbentState: 'UNKNOWN',
      incumbentValue: undefined,
      gap: { reason: 'The incumbent range is unresolved.', affectedSide: 'INCUMBENT' },
    }).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      incumbentState: 'UNKNOWN',
      incumbentValue: undefined,
      gap: { reason: 'Both ranges are unresolved.', affectedSide: 'BOTH' },
    }).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      gap: { reason: 'The seller range is unresolved.', affectedSide: 'INCUMBENT' },
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      sellerState: 'OBSERVED',
      sellerValue: observedRangeFact.value,
      gap: { reason: 'Seller and incumbent units or bases are incompatible; no conversion is performed.', affectedSide: 'INCOMPATIBLE' },
    }).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      sellerState: 'OBSERVED',
      sellerValue: observedRangeFact.value,
      gap: { reason: 'The seller range is unresolved.', affectedSide: 'SELLER' },
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      sellerValue: observedRangeFact.value,
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      incumbentState: 'UNKNOWN',
      incumbentValue: observedRangeFact.value,
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...resolvedFinding,
      kind: 'GAP',
      gap: { reason: 'The seller and incumbent units are incompatible.', affectedSide: 'INCOMPATIBLE' },
    }).success).toBe(false)
  })

  it('preserves STALE finding values while keeping stale comparisons as gaps', () => {
    const staleFinding = {
      kind: 'GAP' as const,
      criterionKey: criterion.key,
      rule: criterion.rule,
      sellerState: 'STALE' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: observedRangeFact.value,
      incumbentValue: observedRangeFact.value,
      evidenceRefs,
      explanation: 'The seller capacity value is historical and no longer current.',
      gap: { reason: 'The seller capacity evidence is stale.', affectedSide: 'SELLER' as const },
    }

    expect(competitiveDisplacementFindingSchema.safeParse(staleFinding).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...staleFinding,
      sellerValue: undefined,
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...staleFinding,
      incumbentState: 'STALE',
      incumbentValue: undefined,
      gap: { reason: 'The incumbent capacity evidence is stale.', affectedSide: 'INCUMBENT' },
    }).success).toBe(false)
  })

  it('limits INCOMPATIBLE GAPs to numeric or range mismatch metadata', () => {
    const mismatchReason = 'Seller and incumbent units or bases are incompatible; no conversion is performed.'
    const numericMismatch = {
      kind: 'GAP' as const,
      criterionKey: 'numeric-mismatch',
      rule: 'HIGHER_IS_BETTER' as const,
      sellerState: 'OBSERVED' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: 100,
      incumbentValue: 90,
      evidenceRefs,
      explanation: mismatchReason,
      gap: { reason: mismatchReason, affectedSide: 'INCOMPATIBLE' as const },
    }

    expect(competitiveDisplacementFindingSchema.safeParse(numericMismatch).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...numericMismatch,
      rule: 'BOOLEAN_TRUE_IS_BETTER',
      sellerValue: true,
      incumbentValue: false,
    }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({
      ...numericMismatch,
      gap: { reason: 'A boolean capability is not comparable.', affectedSide: 'INCOMPATIBLE' },
      rule: 'BOOLEAN_TRUE_IS_BETTER',
      sellerValue: true,
      incumbentValue: false,
    }).success).toBe(false)
  })

  it('requires constraints to be explicit seller-false boolean comparisons', () => {
    const constraint = {
      kind: 'CONSTRAINT' as const,
      criterionKey: 'compliance-certification',
      rule: 'BOOLEAN_TRUE_IS_BETTER' as const,
      sellerState: 'OBSERVED' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: false,
      incumbentValue: true,
      evidenceRefs,
      explanation: 'The seller lacks the incumbent certification capability.',
      constraint: { sellerFactKey: 'compliance-certification', reason: 'The seller capability is explicitly false.' },
    }

    expect(competitiveDisplacementFindingSchema.safeParse(constraint).success).toBe(true)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...constraint, rule: 'HIGHER_IS_BETTER' }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...constraint, sellerValue: true }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...constraint, incumbentValue: false }).success).toBe(false)
    expect(competitiveDisplacementFindingSchema.safeParse({ ...constraint, sellerState: 'UNKNOWN', sellerValue: undefined }).success).toBe(false)
  })

  it('requires canonical distinct evidence references in derivation and contradiction metadata', () => {
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedNumberFact,
      state: 'INFERRED',
      derivation: { ruleId: 'derive-delivery-rate', inputEvidenceRefs: ['evidence-2', 'evidence-1'] },
    }).success).toBe(false)
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedNumberFact,
      state: 'INFERRED',
      derivation: { ruleId: 'derive-delivery-rate', inputEvidenceRefs: ['evidence-1', 'evidence-1'] },
    }).success).toBe(false)
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      state: 'CONTRADICTED',
      value: undefined,
      contradiction: { reason: 'Two records disagree.', evidenceRefs: ['evidence-1', 'evidence-1'] },
    }).success).toBe(false)
    expect(competitiveDisplacementFactSchema.safeParse({
      ...observedBooleanFact,
      state: 'CONTRADICTED',
      value: undefined,
      contradiction: { reason: 'Two records disagree.', evidenceRefs: ['evidence-2', 'evidence-1'] },
    }).success).toBe(false)
  })

  it('requires the exact four named stability factors and state-aligned evidence', () => {
    expect(COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS).toEqual([
      'incumbentDetected',
      'incumbentEvidenceFresh',
      'incumbentSwitchingFriction',
      'incumbentRelationshipStrength',
    ])
    expect(competitiveDisplacementStabilitySchema.safeParse(stability).success).toBe(true)
    expect(competitiveDisplacementStabilitySchema.safeParse({
      ...stability,
      factors: { ...stability.factors, extra: stability.factors.incumbentDetected },
    }).success).toBe(false)
    expect(competitiveDisplacementStabilitySchema.safeParse({
      ...stability,
      state: 'STABLE',
      factors: { ...stability.factors, incumbentDetected: { ...stability.factors.incumbentDetected, evidenceRefs: [] } },
    }).success).toBe(false)
  })

  it('binds tenant and product profile identity while rejecting probability and action fields', () => {
    const result = {
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: {
        productId: 'product-a',
        profileVersion: '3',
        profileFingerprint: 'c'.repeat(64),
      },
      evaluatedAt: '2026-08-11T00:00:00.000Z',
      findings: [{
        kind: 'PARITY' as const,
        criterionKey: criterion.key,
        rule: criterion.rule,
        sellerState: 'OBSERVED' as const,
        incumbentState: 'OBSERVED' as const,
        sellerValue: observedRangeFact.value,
        incumbentValue: observedRangeFact.value,
        evidenceRefs,
        explanation: 'Both parties cover the same production range.',
      }],
      stability,
      evidenceGaps: [],
      warnings: [],
    }

    expect(competitiveDisplacementResultSchema.safeParse(result).success).toBe(true)
    expect(competitiveDisplacementResultSchema.safeParse({ ...result, winProbability: 0.8 }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({ ...result, action: 'START_OUTREACH' }).success).toBe(false)
  })

  it('accepts resolver timestamp precision and rejects sub-millisecond evaluatedAt values', () => {
    const result = {
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: {
        productId: 'product-a',
        profileVersion: '3',
        profileFingerprint: 'c'.repeat(64),
      },
      evaluatedAt: '2026-08-11T00:00:00Z',
      findings: [],
      stability,
      evidenceGaps: [],
      warnings: [],
    }

    for (const evaluatedAt of [
      '2026-08-11T00:00:00Z',
      '2026-08-11T00:00:00.1+08:00',
      '2026-08-11T00:00:00.12+08:00',
      '2026-08-11T00:00:00.123+08:00',
    ]) {
      expect(competitiveDisplacementResultSchema.safeParse({ ...result, evaluatedAt }).success).toBe(true)
    }
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      evaluatedAt: '2026-08-11T00:00:00.1234Z',
    }).success).toBe(false)
  })

  it('closes stability and GAP provenance at the result boundary', () => {
    const closedStability = {
      factors: {
        incumbentDetected: { value: true, evidenceRefs: ['evidence-1'], explanation: 'The incumbent is identified.' },
        incumbentEvidenceFresh: { value: true, evidenceRefs: ['evidence-2'], explanation: 'The evidence is current.' },
        incumbentSwitchingFriction: { value: true, evidenceRefs: ['evidence-3'], explanation: 'Switching friction is documented.' },
        incumbentRelationshipStrength: { value: true, evidenceRefs: ['evidence-4'], explanation: 'The relationship is established.' },
      },
      state: 'STABLE' as const,
      evidenceRefs: ['evidence-1', 'evidence-2', 'evidence-3', 'evidence-4'],
      explanation: 'Every explicit stability factor is true.',
    }
    const gap = {
      kind: 'GAP' as const,
      criterionKey: 'seller-capacity',
      rule: 'RANGE_COVERAGE' as const,
      sellerState: 'UNKNOWN' as const,
      incumbentState: 'OBSERVED' as const,
      incumbentValue: observedRangeFact.value,
      evidenceRefs: ['evidence-1'],
      explanation: 'The seller capacity is unresolved.',
      gap: { reason: 'The seller capacity is unresolved.', affectedSide: 'SELLER' as const },
    }
    const evidenceGap = {
      criterionKey: gap.criterionKey,
      rule: gap.rule,
      sellerState: gap.sellerState,
      incumbentState: gap.incumbentState,
      reason: gap.gap.reason,
      evidenceRefs: gap.evidenceRefs,
      suggestedEvidenceType: 'structured-comparison-evidence',
    }
    const result = {
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: { productId: 'product-a', profileVersion: '3', profileFingerprint: 'c'.repeat(64) },
      evaluatedAt: '2026-08-11T00:00:00.000Z',
      findings: [gap],
      stability: closedStability,
      evidenceGaps: [evidenceGap],
      warnings: [],
    }

    expect(competitiveDisplacementResultSchema.safeParse(result).success).toBe(true)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      stability: { ...closedStability, evidenceRefs: ['evidence-1', 'evidence-2', 'evidence-3'] },
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({ ...result, evidenceGaps: [] }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      evidenceGaps: [{ ...evidenceGap, reason: 'Different gap reason.' }],
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      evidenceGaps: [{ ...evidenceGap, evidenceRefs: ['evidence-2'] }],
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      findings: [],
      evidenceGaps: [evidenceGap],
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      evidenceGaps: [evidenceGap, { ...evidenceGap, criterionKey: 'z-orphan' }],
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      evidenceGaps: [{ ...evidenceGap, suggestedEvidenceType: 'different-evidence-type' }],
    }).success).toBe(false)
  })

  it('rejects noncanonical finding, stability, gap, and warning arrays', () => {
    const finding = (criterionKey: string) => ({
      kind: 'PARITY' as const,
      criterionKey,
      rule: 'RANGE_COVERAGE' as const,
      sellerState: 'OBSERVED' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: { lowerBound: 100, upperBound: 500 },
      incumbentValue: { lowerBound: 100, upperBound: 500 },
      evidenceRefs,
      explanation: 'Both parties cover the same production range.',
    })
    const evidenceGap = (criterionKey: string) => ({
      criterionKey,
      rule: 'RANGE_COVERAGE' as const,
      sellerState: 'UNKNOWN' as const,
      incumbentState: 'OBSERVED' as const,
      reason: 'The seller range is unresolved.',
      evidenceRefs,
    })
    const result = {
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: { productId: 'product-a', profileVersion: '3', profileFingerprint: 'c'.repeat(64) },
      evaluatedAt: '2026-08-11T00:00:00.000Z',
      findings: [finding('a-criterion'), finding('z-criterion')],
      stability,
      evidenceGaps: [evidenceGap('a-criterion'), evidenceGap('z-criterion')],
      warnings: ['a warning', 'z warning'],
    }

    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      findings: [finding('z-criterion'), finding('a-criterion')],
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      stability: { ...stability, evidenceRefs: ['evidence-2', 'evidence-1'] },
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      evidenceGaps: [evidenceGap('z-criterion'), evidenceGap('a-criterion')],
    }).success).toBe(false)
    expect(competitiveDisplacementResultSchema.safeParse({
      ...result,
      warnings: ['z warning', 'a warning'],
    }).success).toBe(false)
  })

  it('rejects duplicate findings', () => {
    const finding = {
      kind: 'PARITY' as const,
      criterionKey: 'a-criterion',
      rule: 'RANGE_COVERAGE' as const,
      sellerState: 'OBSERVED' as const,
      incumbentState: 'OBSERVED' as const,
      sellerValue: { lowerBound: 100, upperBound: 500 },
      incumbentValue: { lowerBound: 100, upperBound: 500 },
      evidenceRefs,
      explanation: 'Both parties cover the same production range.',
    }

    expect(competitiveDisplacementResultSchema.safeParse({
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: { productId: 'product-a', profileVersion: '3', profileFingerprint: 'c'.repeat(64) },
      evaluatedAt: '2026-08-11T00:00:00.000Z',
      findings: [finding, { ...finding }],
      stability,
      evidenceGaps: [],
      warnings: [],
    }).success).toBe(false)
  })

  it('rejects duplicate stability evidence references', () => {
    expect(competitiveDisplacementStabilitySchema.safeParse({
      ...stability,
      evidenceRefs: ['evidence-1', 'evidence-1'],
    }).success).toBe(false)
  })

  it('rejects duplicate evidence gaps', () => {
    const evidenceGap = {
      criterionKey: 'a-criterion',
      rule: 'RANGE_COVERAGE' as const,
      sellerState: 'UNKNOWN' as const,
      incumbentState: 'OBSERVED' as const,
      reason: 'The seller range is unresolved.',
      evidenceRefs,
    }

    expect(competitiveDisplacementResultSchema.safeParse({
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: { productId: 'product-a', profileVersion: '3', profileFingerprint: 'c'.repeat(64) },
      evaluatedAt: '2026-08-11T00:00:00.000Z',
      findings: [],
      stability,
      evidenceGaps: [evidenceGap, { ...evidenceGap }],
      warnings: [],
    }).success).toBe(false)
  })

  it('rejects duplicate warnings', () => {
    expect(competitiveDisplacementResultSchema.safeParse({
      modelVersion: 'competitive-displacement/v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: { productId: 'product-a', profileVersion: '3', profileFingerprint: 'c'.repeat(64) },
      evaluatedAt: '2026-08-11T00:00:00.000Z',
      findings: [],
      stability,
      evidenceGaps: [],
      warnings: ['a warning', 'a warning'],
    }).success).toBe(false)
  })

  it('rejects numeric finding rules with nonnumeric values', () => {
    expect(competitiveDisplacementFindingSchema.safeParse({
      kind: 'ADVANTAGE',
      criterionKey: 'delivery-rate',
      rule: 'HIGHER_IS_BETTER',
      sellerState: 'OBSERVED',
      incumbentState: 'OBSERVED',
      sellerValue: ['98'],
      incumbentValue: 97,
      evidenceRefs,
      explanation: 'The seller delivery rate is higher.',
    }).success).toBe(false)
  })

  it('rejects set finding rules with nonset values', () => {
    expect(competitiveDisplacementFindingSchema.safeParse({
      kind: 'ADVANTAGE',
      criterionKey: 'supported-materials',
      rule: 'SET_COVERAGE',
      sellerState: 'OBSERVED',
      incumbentState: 'OBSERVED',
      sellerValue: true,
      incumbentValue: ['aluminum'],
      evidenceRefs,
      explanation: 'The seller covers the incumbent material set.',
    }).success).toBe(false)
  })
})
