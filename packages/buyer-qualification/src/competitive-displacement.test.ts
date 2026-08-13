import { describe, expect, it } from 'vitest'

import {
  CompetitiveDisplacementError,
  resolveCompetitiveDisplacement,
  type CompetitiveDisplacementCriterionInput,
  type ResolveCompetitiveDisplacementInput,
} from './competitive-displacement.js'

const EVALUATED_AT = '2026-08-11T00:00:00.000Z'

const evidence = (
  id: string,
  overrides: Partial<ResolveCompetitiveDisplacementInput['evidence'][number]> = {},
) => ({
  id,
  tenantId: 'tenant-a',
  structured: true,
  confidence: 0.9,
  observedAt: '2026-08-01T00:00:00.000Z',
  ...overrides,
})

const booleanFact = (
  key: string,
  value: boolean | undefined,
  evidenceRefs: string[],
  state: 'OBSERVED' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED' | 'NOT_APPLICABLE' = 'OBSERVED',
) => ({
  key,
  kind: 'BOOLEAN' as const,
  state,
  ...(value === undefined ? {} : { value }),
  evidenceRefs,
  reason: `${key} is explicitly evidenced.`,
  ...(state === 'CONTRADICTED' ? {
    contradiction: { reason: `${key} has conflicting evidence.`, evidenceRefs: ['ev-seller', 'ev-incumbent'] },
  } : {}),
})

const criterion = (
  overrides: Partial<CompetitiveDisplacementCriterionInput> = {},
): CompetitiveDisplacementCriterionInput => ({
  key: 'compliance',
  sellerFact: booleanFact('seller-compliance', true, ['ev-seller']),
  incumbentFact: booleanFact('incumbent-compliance', false, ['ev-incumbent']),
  rule: 'BOOLEAN_TRUE_IS_BETTER',
  ...overrides,
})

const input = (
  overrides: Partial<ResolveCompetitiveDisplacementInput> = {},
): ResolveCompetitiveDisplacementInput => ({
  tenantId: 'tenant-a',
  buyerCompanyId: 'buyer-a',
  productProfile: {
    productId: 'product-a',
    profileVersion: '1',
    profileFingerprint: 'a'.repeat(64),
  },
  evaluatedAt: EVALUATED_AT,
  evidence: [evidence('ev-seller'), evidence('ev-incumbent'), evidence('ev-stability')],
  criteria: [criterion()],
  stabilityFactors: {
    incumbentDetected: { value: true, evidenceRefs: ['ev-stability'], explanation: 'The current incumbent is identified.' },
    incumbentEvidenceFresh: { value: true, evidenceRefs: ['ev-stability'], explanation: 'The incumbent evidence is current.' },
    incumbentSwitchingFriction: { value: true, evidenceRefs: ['ev-stability'], explanation: 'The change process has explicit friction.' },
    incumbentRelationshipStrength: { value: true, evidenceRefs: ['ev-stability'], explanation: 'The relationship is explicitly established.' },
  },
  ...overrides,
})

const sparseArray = <T>(items: readonly T[]): T[] => {
  const copy = [...items]
  delete copy[0]
  return copy
}

const augmentedArray = <T>(items: readonly T[]): T[] => {
  const copy = [...items] as T[] & { prose?: string }
  copy.prose = 'narrative'
  return copy
}

describe('competitive displacement comparator', () => {
  it('resolves boolean advantage, constraint, and parity from explicit structured evidence', () => {
    const advantage = resolveCompetitiveDisplacement(input())
    const disadvantage = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      sellerFact: booleanFact('seller-compliance', false, ['ev-seller']),
      incumbentFact: booleanFact('incumbent-compliance', true, ['ev-incumbent']),
    })] }))
    const parity = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      incumbentFact: booleanFact('incumbent-compliance', true, ['ev-incumbent']),
    })] }))

    expect(advantage.findings[0]).toMatchObject({ kind: 'ADVANTAGE', evidenceRefs: ['ev-incumbent', 'ev-seller'] })
    expect(disadvantage.findings[0].kind).toBe('CONSTRAINT')
    expect(parity.findings[0].kind).toBe('PARITY')
  })

  it('uses exact-unit numeric direction rules without conversion', () => {
    const higher = criterion({
      key: 'delivery-rate',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-rate', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-rate', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })
    const lower = criterion({
      key: 'lead-time',
      rule: 'LOWER_IS_BETTER',
      sellerFact: { key: 'seller-lead-time', kind: 'NUMBER', state: 'OBSERVED', value: 4, unit: 'days', basis: 'lead-time-audit-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller lead time.' },
      incumbentFact: { key: 'incumbent-lead-time', kind: 'NUMBER', state: 'OBSERVED', value: 5, unit: 'days', basis: 'lead-time-audit-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent lead time.' },
    })

    const result = resolveCompetitiveDisplacement(input({ criteria: [higher, lower] }))

    expect(result.findings.map((finding) => finding.kind)).toEqual(['ADVANTAGE', 'ADVANTAGE'])
  })

  it('requires seller set and range coverage of incumbent requirements', () => {
    const setCoverage = criterion({
      key: 'material-coverage',
      rule: 'SET_COVERAGE',
      sellerFact: { key: 'seller-materials', kind: 'SET', state: 'OBSERVED', value: ['steel', 'aluminum', 'steel'], evidenceRefs: ['ev-seller'], reason: 'Seller material matrix.' },
      incumbentFact: { key: 'incumbent-materials', kind: 'SET', state: 'OBSERVED', value: ['aluminum', 'steel'], evidenceRefs: ['ev-incumbent'], reason: 'Incumbent material matrix.' },
    })
    const partialSet = criterion({
      key: 'partial-material-coverage',
      rule: 'SET_COVERAGE',
      sellerFact: { key: 'seller-materials-partial', kind: 'SET', state: 'OBSERVED', value: ['steel'], evidenceRefs: ['ev-seller'], reason: 'Seller material matrix.' },
      incumbentFact: { key: 'incumbent-materials-partial', kind: 'SET', state: 'OBSERVED', value: ['aluminum', 'steel'], evidenceRefs: ['ev-incumbent'], reason: 'Incumbent material matrix.' },
    })
    const superset = criterion({
      key: 'superset-material-coverage',
      rule: 'SET_COVERAGE',
      sellerFact: { key: 'seller-materials-superset', kind: 'SET', state: 'OBSERVED', value: ['aluminum', 'brass', 'steel'], evidenceRefs: ['ev-seller'], reason: 'Seller material matrix.' },
      incumbentFact: { key: 'incumbent-materials-superset', kind: 'SET', state: 'OBSERVED', value: ['aluminum', 'steel'], evidenceRefs: ['ev-incumbent'], reason: 'Incumbent material matrix.' },
    })
    const rangeCoverage = criterion({
      key: 'volume-coverage',
      rule: 'RANGE_COVERAGE',
      sellerFact: { key: 'seller-volume', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 10, upperBound: 100 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-seller'], reason: 'Seller capacity range.' },
      incumbentFact: { key: 'incumbent-volume', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 20, upperBound: 90 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Incumbent capacity range.' },
    })

    const result = resolveCompetitiveDisplacement(input({ criteria: [setCoverage, partialSet, superset, rangeCoverage] }))

    expect(result.findings.map((finding) => finding.kind)).toEqual(['PARITY', 'DISADVANTAGE', 'ADVANTAGE', 'ADVANTAGE'])
  })

  it('emits constraints only for an explicit seller false against a satisfied incumbent comparison', () => {
    const constrained = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      sellerFact: booleanFact('seller-compliance', false, ['ev-seller']),
      incumbentFact: booleanFact('incumbent-compliance', true, ['ev-incumbent']),
    })] }))
    const unknown = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      sellerFact: booleanFact('seller-compliance', undefined, [], 'UNKNOWN'),
    })] }))
    const missingIncumbent = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      incumbentFact: booleanFact('incumbent-compliance', undefined, [], 'UNKNOWN'),
    })] }))

    expect(constrained.findings[0]).toMatchObject({ kind: 'CONSTRAINT', constraint: { sellerFactKey: 'seller-compliance' } })
    expect(unknown.findings[0]).toMatchObject({ kind: 'GAP', gap: { affectedSide: 'SELLER' } })
    expect(unknown.evidenceGaps).toHaveLength(1)
    expect(missingIncumbent.findings[0]).toMatchObject({ kind: 'GAP', gap: { affectedSide: 'INCUMBENT' } })
  })

  it('keeps NOT_APPLICABLE facts as gaps rather than treating them as disadvantages', () => {
    const result = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      sellerFact: booleanFact('seller-compliance', undefined, [], 'NOT_APPLICABLE'),
    })] }))

    expect(result.findings[0]).toMatchObject({ kind: 'GAP', gap: { affectedSide: 'SELLER' }, sellerState: 'NOT_APPLICABLE' })
  })

  it('preserves stale and contradicted facts as gaps and treats incompatible units as gaps', () => {
    const stale = criterion({ sellerFact: booleanFact('seller-compliance', true, ['ev-seller'], 'STALE') })
    const contradicted = criterion({ key: 'contradicted-compliance', sellerFact: booleanFact('seller-contradicted', undefined, [], 'CONTRADICTED') })
    const mismatch = criterion({
      key: 'unit-mismatch',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-rate', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-rate', kind: 'NUMBER', state: 'OBSERVED', value: 9500, unit: 'basis-points', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })

    const result = resolveCompetitiveDisplacement(input({ criteria: [stale, contradicted, mismatch] }))

    expect(result.findings.map((finding) => finding.kind)).toEqual(['GAP', 'GAP', 'GAP'])
    expect(result.findings.map((finding) => finding.gap?.affectedSide)).toEqual(['SELLER', 'SELLER', 'INCOMPATIBLE'])
  })

  it('marks expired inferred facts STALE and preserves their derivation evidence in the gap', () => {
    const result = resolveCompetitiveDisplacement(input({
      evidence: [evidence('ev-seller', { expiresAt: EVALUATED_AT }), evidence('ev-incumbent'), evidence('ev-stability')],
      criteria: [criterion({
        sellerFact: {
          key: 'seller-expired-inference', kind: 'BOOLEAN', state: 'INFERRED', value: true, evidenceRefs: [],
          reason: 'The capability was derived from now-expired evidence.',
          derivation: { ruleId: 'expired-seller-capability/v1', inputEvidenceRefs: ['ev-seller'] },
        },
      })],
    }))

    expect(result.findings[0]).toMatchObject({ kind: 'GAP', sellerState: 'STALE', gap: { affectedSide: 'SELLER' } })
    expect(result.findings[0]!.evidenceRefs).toEqual(['ev-incumbent', 'ev-seller'])
  })

  it('rejects an expired inferred fact that was invalid before stale transformation', () => {
    const invalid = input({
      evidence: [evidence('ev-seller', { expiresAt: EVALUATED_AT }), evidence('ev-incumbent'), evidence('ev-stability')],
      criteria: [criterion({
        sellerFact: {
          key: 'seller-invalid-expired-inference', kind: 'BOOLEAN', state: 'INFERRED', value: true,
          evidenceRefs: ['ev-seller'], reason: 'Missing required derivation metadata.',
        },
      })],
    })

    expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
  })

  it('includes derivation-only supporting evidence in resolved finding provenance', () => {
    const derived = criterion({
      sellerFact: {
        key: 'seller-compliance', kind: 'BOOLEAN', state: 'INFERRED', value: true, evidenceRefs: [],
        reason: 'The seller capability is deterministically derived.',
        derivation: { ruleId: 'seller-compliance-derivation/v1', inputEvidenceRefs: ['ev-derived'] },
      },
    })

    const result = resolveCompetitiveDisplacement(input({
      evidence: [evidence('ev-seller'), evidence('ev-incumbent'), evidence('ev-stability'), evidence('ev-derived')],
      criteria: [derived],
    }))

    expect(result.findings[0]!.evidenceRefs).toEqual(['ev-derived', 'ev-incumbent'])
  })

  it('includes contradiction evidence in gap finding provenance', () => {
    const contradicted = criterion({
      sellerFact: {
        key: 'seller-compliance', kind: 'BOOLEAN', state: 'CONTRADICTED', evidenceRefs: [],
        reason: 'Seller records conflict.',
        contradiction: { reason: 'Two seller records disagree.', evidenceRefs: ['ev-conflict-a', 'ev-conflict-b'] },
      },
    })

    const result = resolveCompetitiveDisplacement(input({
      evidence: [
        evidence('ev-seller'), evidence('ev-incumbent'), evidence('ev-stability'), evidence('ev-conflict-a'), evidence('ev-conflict-b'),
      ],
      criteria: [contradicted],
    }))

    expect(result.findings[0]!.evidenceRefs).toEqual(['ev-conflict-a', 'ev-conflict-b', 'ev-incumbent'])
  })

  it('rejects malformed evidence before resolving references', () => {
    for (const invalid of [
      input({ evaluatedAt: '2026-08-11T00:00:00.0000Z' }),
      input({ evidence: [evidence('ev-seller'), evidence('ev-seller')] }),
      input({ evidence: [evidence('ev-seller', { tenantId: 'tenant-b' })] }),
      input({ evidence: [evidence('ev-seller', { structured: false })] }),
      input({ evidence: [evidence('ev-seller', { observedAt: '2026-08-12T00:00:00.000Z' })] }),
      input({ evidence: [
        evidence('ev-seller', { observedAt: '2026-02-30T00:00:00.000Z' }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [
        evidence('ev-seller', { observedAt: '2026-08-01T00:00:00.000' }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [evidence('ev-seller', { confidence: 1.1 })] }),
      input({ evidence: [
        evidence('ev-seller', { observedAt: '2026-08-01T00:00:00.0001Z' }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [
        evidence('ev-seller', { expiresAt: '2026-08-02T00:00:00.00001Z' }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [evidence('ev-seller', { expiresAt: '2026-07-31T00:00:00.000Z' })] }),
      input({ evidence: [
        evidence('ev-seller', { structured: 1 as unknown as boolean }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [
        evidence('ev-seller', { expiresAt: '' }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [
        evidence('ev-seller', { expiresAt: 42 as unknown as string }), evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ evidence: [
        { ...evidence('ev-seller'), prose: 'unstructured narrative' } as unknown as ResolveCompetitiveDisplacementInput['evidence'][number],
        evidence('ev-incumbent'), evidence('ev-stability'),
      ] }),
      input({ criteria: [criterion({ sellerFact: booleanFact('seller-compliance', true, ['missing']) })] }),
    ]) {
      expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
    }
  })

  it('derives stability only from all four named boolean factors', () => {
    const notStable = input()
    notStable.stabilityFactors.incumbentSwitchingFriction.value = false
    const unknown = input()
    unknown.stabilityFactors.incumbentRelationshipStrength = { value: undefined, evidenceRefs: [], explanation: 'Relationship evidence is unavailable.' }

    expect(resolveCompetitiveDisplacement(input()).stability).toMatchObject({ state: 'STABLE', evidenceRefs: ['ev-stability'] })
    expect(resolveCompetitiveDisplacement(notStable).stability.state).toBe('NOT_STABLE')
    expect(resolveCompetitiveDisplacement(unknown).stability.state).toBe('UNKNOWN')
  })

  it('does not mark the incumbent stable when a known stability factor relies on expired evidence', () => {
    const expiredStabilityEvidence = input()
    expiredStabilityEvidence.evidence[2]!.expiresAt = EVALUATED_AT

    const result = resolveCompetitiveDisplacement(expiredStabilityEvidence)

    expect(result.stability).toMatchObject({ state: 'UNKNOWN', factors: { incumbentEvidenceFresh: { evidenceRefs: ['ev-stability'] } } })
    expect(result.stability.factors.incumbentEvidenceFresh.value).toBeUndefined()
  })

  it('rejects a non-boolean stability value before expired evidence can hide it', () => {
    const invalid = input({
      evidence: [evidence('ev-seller'), evidence('ev-incumbent'), evidence('ev-stability', { expiresAt: EVALUATED_AT })],
    })
    invalid.stabilityFactors.incumbentEvidenceFresh.value = 'true' as unknown as boolean

    expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
  })

  it('requires exact matching numeric and range bases while preserving valid matching bases', () => {
    const basisMismatch = criterion({
      key: 'basis-mismatch',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-rate-basis-mismatch', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-rate-basis-mismatch', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'percent', basis: 'marketing-claim-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })
    const matchingBasis = criterion({
      key: 'basis-match',
      rule: 'RANGE_COVERAGE',
      sellerFact: { key: 'seller-volume-basis-match', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 10, upperBound: 100 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-seller'], reason: 'Seller capacity range.' },
      incumbentFact: { key: 'incumbent-volume-basis-match', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 20, upperBound: 90 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Incumbent capacity range.' },
    })

    const result = resolveCompetitiveDisplacement(input({ criteria: [basisMismatch, matchingBasis] }))

    expect(result.findings.map((finding) => finding.kind)).toEqual(['ADVANTAGE', 'GAP'])
    expect(result.findings[1]).toMatchObject({ gap: { affectedSide: 'INCOMPATIBLE' } })
  })

  it('emits an incompatible gap for a direct RANGE basis mismatch', () => {
    const result = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      key: 'range-basis-mismatch',
      rule: 'RANGE_COVERAGE',
      sellerFact: { key: 'seller-volume-range-mismatch', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 10, upperBound: 100 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-seller'], reason: 'Seller capacity range.' },
      incumbentFact: { key: 'incumbent-volume-range-mismatch', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 20, upperBound: 90 }, unit: 'units/month', basis: 'marketing-claim-v1', evidenceRefs: ['ev-incumbent'], reason: 'Incumbent capacity range.' },
    })] }))

    expect(result.findings[0]).toMatchObject({ kind: 'GAP', gap: { affectedSide: 'INCOMPATIBLE' } })
  })

  it('scopes an incompatible comparison to the unresolved side when one fact is unresolved', () => {
    const result = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      key: 'unresolved-incompatible',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-unknown-rate', kind: 'NUMBER', state: 'UNKNOWN', unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: [], reason: 'Seller rate is unavailable.' },
      incumbentFact: { key: 'incumbent-rate', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'basis-points', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })] }))

    expect(result.findings[0]).toMatchObject({ kind: 'GAP', gap: { affectedSide: 'SELLER' } })
    expect(result.findings[0]!.sellerValue).toBeUndefined()
  })

  it('rejects unknown runtime fields on facts and criteria with CompetitiveDisplacementError', () => {
    const unknownFact = {
      ...booleanFact('seller-compliance', true, ['ev-seller']),
      prose: 'seller narrative',
    }
    const unknownCriterion = {
      ...criterion(),
      prose: 'criterion narrative',
    }

    for (const invalid of [
      input({ criteria: [criterion({ sellerFact: unknownFact as unknown as CompetitiveDisplacementCriterionInput['sellerFact'] })] }),
      input({ criteria: [unknownCriterion as unknown as CompetitiveDisplacementCriterionInput] }),
    ]) {
      expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
    }
  })

  it('rejects unknown RANGE value and stability-factor fields at the runtime boundary', () => {
    const rangeWithUnknownValue = criterion({
      key: 'range-unknown-value',
      rule: 'RANGE_COVERAGE',
      sellerFact: {
        key: 'seller-range-unknown-value', kind: 'RANGE', state: 'OBSERVED',
        value: { lowerBound: 10, upperBound: 100, prose: 'narrative' } as unknown as { lowerBound: number; upperBound: number },
        unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-seller'], reason: 'Seller capacity range.',
      },
      incumbentFact: { key: 'incumbent-range-unknown-value', kind: 'RANGE', state: 'OBSERVED', value: { lowerBound: 20, upperBound: 90 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Incumbent capacity range.' },
    })
    const stabilityWithUnknownField = input()
    stabilityWithUnknownField.stabilityFactors.incumbentDetected = {
      ...stabilityWithUnknownField.stabilityFactors.incumbentDetected,
      prose: 'narrative',
    } as unknown as typeof stabilityWithUnknownField.stabilityFactors.incumbentDetected

    expect(() => resolveCompetitiveDisplacement(input({ criteria: [rangeWithUnknownValue] }))).toThrow(CompetitiveDisplacementError)
    expect(() => resolveCompetitiveDisplacement(stabilityWithUnknownField)).toThrow(CompetitiveDisplacementError)
  })

  it('rejects malformed reference collections with CompetitiveDisplacementError', () => {
    const directRefs = booleanFact('seller-malformed-refs', true, ['ev-seller']) as Record<string, unknown>
    directRefs.evidenceRefs = null
    const derivationRefs = booleanFact('seller-malformed-derivation-refs', true, []) as Record<string, unknown>
    derivationRefs.state = 'INFERRED'
    derivationRefs.derivation = { ruleId: 'malformed-refs/v1', inputEvidenceRefs: 'ev-seller' }
    const contradictionRefs = booleanFact('seller-malformed-contradiction-refs', undefined, [], 'CONTRADICTED') as Record<string, unknown>
    contradictionRefs.contradiction = { reason: 'Conflicting records.', evidenceRefs: null }
    const stabilityRefs = input()
    stabilityRefs.stabilityFactors.incumbentDetected = {
      ...stabilityRefs.stabilityFactors.incumbentDetected,
      evidenceRefs: 'ev-stability',
    } as unknown as typeof stabilityRefs.stabilityFactors.incumbentDetected

    for (const invalid of [
      input({ criteria: [criterion({ sellerFact: directRefs as unknown as CompetitiveDisplacementCriterionInput['sellerFact'] })] }),
      input({ criteria: [criterion({ sellerFact: derivationRefs as unknown as CompetitiveDisplacementCriterionInput['sellerFact'] })] }),
      input({ criteria: [criterion({ sellerFact: contradictionRefs as unknown as CompetitiveDisplacementCriterionInput['sellerFact'] })] }),
      stabilityRefs,
    ]) {
      expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
    }
  })

  it('rejects sparse and enumerable-augmented runtime arrays at every comparator boundary', () => {
    const sparseEvidence = input({ evidence: sparseArray(input().evidence) })
    const augmentedEvidence = input({ evidence: augmentedArray(input().evidence) })
    const sparseCriteria = input({ criteria: sparseArray([criterion()]) })
    const augmentedCriteria = input({ criteria: augmentedArray([criterion()]) })

    const setCriterion = (value: string[]) => criterion({
      key: 'array-boundary-set',
      rule: 'SET_COVERAGE',
      sellerFact: { key: 'seller-array-boundary-set', kind: 'SET', state: 'OBSERVED', value, evidenceRefs: ['ev-seller'], reason: 'Seller set.' },
      incumbentFact: { key: 'incumbent-array-boundary-set', kind: 'SET', state: 'OBSERVED', value: ['steel'], evidenceRefs: ['ev-incumbent'], reason: 'Incumbent set.' },
    })
    const sparseSet = input({ criteria: [setCriterion(sparseArray(['steel', 'aluminum']))] })
    const augmentedSet = input({ criteria: [setCriterion(augmentedArray(['steel']))] })

    const directRefs = (refs: string[]) => criterion({ sellerFact: booleanFact('seller-array-boundary-refs', true, refs) })
    const sparseRefs = input({ criteria: [directRefs(sparseArray(['ev-seller']))] })
    const augmentedRefs = input({ criteria: [directRefs(augmentedArray(['ev-seller']))] })

    const derived = (refs: string[]) => criterion({ sellerFact: {
      key: 'seller-array-boundary-derivation', kind: 'BOOLEAN', state: 'INFERRED', value: true, evidenceRefs: [], reason: 'Derived seller fact.',
      derivation: { ruleId: 'array-boundary/v1', inputEvidenceRefs: refs },
    } })
    const sparseDerivationRefs = input({ criteria: [derived(sparseArray(['ev-seller']))] })
    const augmentedDerivationRefs = input({ criteria: [derived(augmentedArray(['ev-seller']))] })

    const contradicted = (refs: string[]) => criterion({ sellerFact: {
      key: 'seller-array-boundary-contradiction', kind: 'BOOLEAN', state: 'CONTRADICTED', evidenceRefs: [], reason: 'Conflicting seller fact.',
      contradiction: { reason: 'Conflicting records.', evidenceRefs: refs },
    } })
    const sparseContradictionRefs = input({ criteria: [contradicted(sparseArray(['ev-seller']))] })
    const augmentedContradictionRefs = input({ criteria: [contradicted(augmentedArray(['ev-seller']))] })

    const stabilityWithSparseRefs = input()
    stabilityWithSparseRefs.stabilityFactors.incumbentDetected.evidenceRefs = sparseArray(['ev-stability'])
    const stabilityWithAugmentedRefs = input()
    stabilityWithAugmentedRefs.stabilityFactors.incumbentDetected.evidenceRefs = augmentedArray(['ev-stability'])

    for (const invalid of [
      sparseEvidence, augmentedEvidence, sparseCriteria, augmentedCriteria,
      sparseSet, augmentedSet, sparseRefs, augmentedRefs,
      sparseDerivationRefs, augmentedDerivationRefs, sparseContradictionRefs, augmentedContradictionRefs,
      stabilityWithSparseRefs, stabilityWithAugmentedRefs,
    ]) {
      expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
    }
  })

  it('rejects malformed outer input, profile, criteria, and stability shapes with CompetitiveDisplacementError', () => {
    const base = input()
    for (const invalid of [
      null,
      { ...base, productProfile: null },
      { ...base, productProfile: 'profile' },
      { ...base, evidence: {} },
      { ...base, criteria: {} },
      { ...base, stabilityFactors: null },
    ]) {
      expect(() => resolveCompetitiveDisplacement(invalid as unknown as ResolveCompetitiveDisplacementInput)).toThrow(CompetitiveDisplacementError)
    }
  })

  it('turns missing, blank, and non-string numeric/range unit or basis into CompetitiveDisplacementError', () => {
    const numberFact = { key: 'seller-rate-runtime-validation', kind: 'NUMBER' as const, state: 'OBSERVED' as const, value: 98, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' }
    const rangeFact = { key: 'seller-volume-runtime-validation', kind: 'RANGE' as const, state: 'OBSERVED' as const, value: { lowerBound: 10, upperBound: 100 }, unit: 'units/month', basis: 'audited-capacity-report-v1', evidenceRefs: ['ev-seller'], reason: 'Seller capacity range.' }
    const cases = [
      ['NUMBER', numberFact, 'HIGHER_IS_BETTER' as const],
      ['RANGE', rangeFact, 'RANGE_COVERAGE' as const],
    ] as const

    for (const [kind, fact, rule] of cases) {
      for (const field of ['unit', 'basis'] as const) {
        for (const badValue of [undefined, '   ', 42]) {
          const malformedFact: Record<string, unknown> = { ...fact, [field]: badValue }
          if (badValue === undefined) delete malformedFact[field]
          const invalid = input({ criteria: [criterion({
            key: `${kind.toLowerCase()}-${field}-${String(badValue)}`,
            rule,
            sellerFact: malformedFact as unknown as CompetitiveDisplacementCriterionInput['sellerFact'],
            incumbentFact: fact as unknown as CompetitiveDisplacementCriterionInput['sellerFact'],
          })] })

          expect(() => resolveCompetitiveDisplacement(invalid)).toThrow(CompetitiveDisplacementError)
        }
      }
    }
  })

  it('normalizes input order and fingerprint-relevant evidence metadata without exposing activation fields', () => {
    const canonical = resolveCompetitiveDisplacement(input())
    const reordered = input({
      evidence: [evidence('ev-stability'), evidence('ev-incumbent'), evidence('ev-seller')],
      criteria: [criterion({
        sellerFact: booleanFact('seller-compliance', true, ['ev-seller', 'ev-seller']),
        incumbentFact: booleanFact('incumbent-compliance', false, ['ev-incumbent', 'ev-incumbent']),
      })],
    })
    const metadataChanged = input({ evidence: [
      evidence('ev-seller', { confidence: 0.8 }), evidence('ev-incumbent'), evidence('ev-stability'),
    ] })

    const reorderedResult = resolveCompetitiveDisplacement(reordered)
    const metadataChangedResult = resolveCompetitiveDisplacement(metadataChanged)

    expect(reorderedResult).toEqual(canonical)
    expect(metadataChangedResult.inputFingerprint).not.toBe(canonical.inputFingerprint)
    expect(JSON.stringify(canonical)).not.toMatch(/"(?:action|probability|winProbability|score)"/i)
  })

  it('preserves exact evidence confidence precision in the input fingerprint', () => {
    const first = resolveCompetitiveDisplacement(input({ evidence: [
      evidence('ev-seller', { confidence: 0.12345678901234 }), evidence('ev-incumbent'), evidence('ev-stability'),
    ] }))
    const second = resolveCompetitiveDisplacement(input({ evidence: [
      evidence('ev-seller', { confidence: 0.12345678901235 }), evidence('ev-incumbent'), evidence('ev-stability'),
    ] }))

    expect(first.inputFingerprint).not.toBe(second.inputFingerprint)
  })

  it('changes the fingerprint when both numeric fact bases change while findings remain equivalent', () => {
    const canonical = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      key: 'matching-basis-fingerprint',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-matching-basis', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-matching-basis', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })] }))
    const changed = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      key: 'matching-basis-fingerprint',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-matching-basis', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'seller-audit-v2', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-matching-basis', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'percent', basis: 'seller-audit-v2', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })] }))

    expect(changed.findings).toEqual(canonical.findings)
    expect(changed.inputFingerprint).not.toBe(canonical.inputFingerprint)
  })

  it('changes the input fingerprint when only a numeric fact basis changes', () => {
    const canonical = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      key: 'basis-fingerprint',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-basis-fingerprint', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-basis-fingerprint', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })] }))
    const basisChanged = resolveCompetitiveDisplacement(input({ criteria: [criterion({
      key: 'basis-fingerprint',
      rule: 'HIGHER_IS_BETTER',
      sellerFact: { key: 'seller-basis-fingerprint', kind: 'NUMBER', state: 'OBSERVED', value: 98, unit: 'percent', basis: 'seller-claim-v2', evidenceRefs: ['ev-seller'], reason: 'Measured seller rate.' },
      incumbentFact: { key: 'incumbent-basis-fingerprint', kind: 'NUMBER', state: 'OBSERVED', value: 95, unit: 'percent', basis: 'delivery-performance-report-v1', evidenceRefs: ['ev-incumbent'], reason: 'Measured incumbent rate.' },
    })] }))

    expect(basisChanged.inputFingerprint).not.toBe(canonical.inputFingerprint)
  })

  it('orders criterion keys by code unit so mixed-case output satisfies the canonical result contract', () => {
    const result = resolveCompetitiveDisplacement(input({
      criteria: [criterion({ key: 'a' }), criterion({ key: 'A' })],
    }))

    expect(result.findings.map((finding) => finding.criterionKey)).toEqual(['A', 'a'])
  })
})
