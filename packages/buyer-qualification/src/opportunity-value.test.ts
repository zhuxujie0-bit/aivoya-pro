import { describe, expect, it } from 'vitest'

import {
  OpportunityValueError,
  resolveOpportunityValueRanges,
  type ResolveOpportunityValueRangesInput,
} from './opportunity-value.js'

const EVALUATED_AT = '2026-08-10T00:00:00.000Z'

const evidence = (
  id: string,
  overrides: Partial<ResolveOpportunityValueRangesInput['evidence'][number]> = {},
) => ({
  id,
  tenantId: 'tenant-a',
  structured: true,
  confidence: 0.9,
  observedAt: '2026-08-01T00:00:00.000Z',
  ...overrides,
})

const baseInput = (): ResolveOpportunityValueRangesInput => ({
  tenantId: 'tenant-a',
  buyerCompanyId: 'buyer-a',
  productProfile: {
    productId: 'product-a',
    profileVersion: '3',
    profileFingerprint: 'a'.repeat(64),
  },
  evaluatedAt: EVALUATED_AT,
  evidence: [
    evidence('ev-demand'),
    evidence('ev-order'),
    evidence('ev-repeat'),
    evidence('ev-share'),
  ],
  assertions: {
    ANNUAL_CATEGORY_DEMAND: [{
      state: 'OBSERVED',
      basis: { kind: 'QUANTITY', unit: 'units/year' },
      lowerBound: 10_000,
      upperBound: 15_000,
      evidenceRefs: ['ev-demand'],
      reason: 'Audited annual category purchasing range.',
    }],
    PROBABLE_ORDER_SIZE: [{
      state: 'OBSERVED',
      basis: { kind: 'MONETARY', currency: 'USD' },
      lowerBound: 50_000,
      upperBound: 80_000,
      evidenceRefs: ['ev-order'],
      reason: 'Approved category order records.',
    }],
    REPEAT_PURCHASE_FREQUENCY: [{
      state: 'INFERRED',
      basis: { kind: 'FREQUENCY', unit: 'orders/year' },
      lowerBound: 4,
      upperBound: 6,
      evidenceRefs: ['ev-repeat'],
      reason: 'Frequency range derived from explicit completed orders.',
      derivation: {
        ruleId: 'completed-orders-per-observed-year-v1',
        inputEvidenceRefs: ['ev-repeat'],
      },
    }],
    SELLER_ADDRESSABLE_SHARE: [{
      state: 'INFERRED',
      basis: { kind: 'RATIO' },
      lowerBound: 0.2,
      upperBound: 0.35,
      evidenceRefs: ['ev-share'],
      reason: 'Share is bounded by explicit seller capacity and buyer demand.',
      derivation: {
        ruleId: 'capacity-demand-bound-v1',
        inputEvidenceRefs: ['ev-share'],
      },
    }],
  },
})

describe('opportunity value ranges', () => {
  it('resolves all four evidence-supported ranges without a point estimate', () => {
    const result = resolveOpportunityValueRanges(baseInput())

    expect(result.ranges.annualCategoryDemand).toMatchObject({
      state: 'OBSERVED',
      lowerBound: 10_000,
      upperBound: 15_000,
    })
    expect(result.ranges.probableOrderSize.basis).toEqual({ kind: 'MONETARY', currency: 'USD' })
    expect(result.ranges.repeatPurchaseFrequency.state).toBe('INFERRED')
    expect(result.ranges.sellerAddressableShare.upperBound).toBe(0.35)
    expect(JSON.stringify(result)).not.toMatch(/"(?:estimate|midpoint|expectedValue)"/)
  })

  it('keeps missing metrics UNKNOWN instead of inventing zero ranges', () => {
    const input = baseInput()
    input.assertions = {}

    const result = resolveOpportunityValueRanges(input)

    expect(result.ranges.annualCategoryDemand).toMatchObject({ state: 'UNKNOWN' })
    expect(result.ranges.annualCategoryDemand.lowerBound).toBeUndefined()
    expect(result.evidenceGaps.map((gap) => gap.metric)).toEqual([
      'ANNUAL_CATEGORY_DEMAND',
      'PROBABLE_ORDER_SIZE',
      'REPEAT_PURCHASE_FREQUENCY',
      'SELLER_ADDRESSABLE_SHARE',
    ])
  })

  it('intersects compatible intervals conservatively and marks the result inferred', () => {
    const input = baseInput()
    input.evidence.push(evidence('ev-demand-2', { confidence: 0.8 }))
    input.assertions.ANNUAL_CATEGORY_DEMAND!.push({
      state: 'OBSERVED',
      basis: { kind: 'QUANTITY', unit: 'units/year' },
      lowerBound: 12_000,
      upperBound: 18_000,
      evidenceRefs: ['ev-demand-2'],
      reason: 'Second audited purchasing range.',
    })

    const result = resolveOpportunityValueRanges(input)

    expect(result.ranges.annualCategoryDemand).toMatchObject({
      state: 'INFERRED',
      lowerBound: 12_000,
      upperBound: 15_000,
      confidence: 0.8,
      derivation: { ruleId: 'opportunity-value/intersect-compatible-ranges-v1' },
    })
  })

  it('preserves incompatible or disjoint evidence as a contradiction', () => {
    const input = baseInput()
    input.evidence.push(evidence('ev-demand-2'))
    input.assertions.ANNUAL_CATEGORY_DEMAND!.push({
      state: 'OBSERVED',
      basis: { kind: 'QUANTITY', unit: 'units/year' },
      lowerBound: 20_000,
      upperBound: 25_000,
      evidenceRefs: ['ev-demand-2'],
      reason: 'Conflicting audited range.',
    })

    const result = resolveOpportunityValueRanges(input)

    expect(result.ranges.annualCategoryDemand).toMatchObject({
      state: 'CONTRADICTED',
      contradiction: { evidenceRefs: ['ev-demand', 'ev-demand-2'] },
    })
  })

  it('uses caller time to mark stale-only ranges and reports ignored stale assertions', () => {
    const staleOnly = baseInput()
    staleOnly.evidence[0]!.expiresAt = '2026-08-09T00:00:00.000Z'
    const staleResult = resolveOpportunityValueRanges(staleOnly)
    expect(staleResult.ranges.annualCategoryDemand.state).toBe('STALE')

    const mixed = baseInput()
    mixed.evidence.push(evidence('ev-demand-stale', { expiresAt: '2026-08-09T00:00:00.000Z' }))
    mixed.assertions.ANNUAL_CATEGORY_DEMAND!.push({
      state: 'OBSERVED',
      basis: { kind: 'QUANTITY', unit: 'units/year' },
      lowerBound: 9_000,
      upperBound: 16_000,
      evidenceRefs: ['ev-demand-stale'],
      reason: 'Expired annual range.',
    })
    const mixedResult = resolveOpportunityValueRanges(mixed)
    expect(mixedResult.ranges.annualCategoryDemand.state).toBe('OBSERVED')
    expect(mixedResult.warnings).toContain('ANNUAL_CATEGORY_DEMAND: ignored_stale_evidence ev-demand-stale')
  })

  it('keeps NOT_APPLICABLE and a supported zero distinct from UNKNOWN', () => {
    const input = baseInput()
    input.assertions.REPEAT_PURCHASE_FREQUENCY = [{
      state: 'NOT_APPLICABLE',
      evidenceRefs: [],
      reason: 'The scoped product is explicitly a one-time capital purchase.',
    }]
    input.assertions.PROBABLE_ORDER_SIZE = [{
      state: 'OBSERVED',
      basis: { kind: 'QUANTITY', unit: 'units/order' },
      lowerBound: 0,
      upperBound: 0,
      evidenceRefs: ['ev-order'],
      reason: 'The explicit cancelled order contained zero units.',
    }]

    const result = resolveOpportunityValueRanges(input)

    expect(result.ranges.repeatPurchaseFrequency.state).toBe('NOT_APPLICABLE')
    expect(result.ranges.probableOrderSize).toMatchObject({ state: 'OBSERVED', lowerBound: 0, upperBound: 0 })
  })

  it('rejects cross-tenant, unstructured, future, and unresolved evidence', () => {
    const crossTenant = baseInput()
    crossTenant.evidence[0]!.tenantId = 'tenant-b'
    expect(() => resolveOpportunityValueRanges(crossTenant)).toThrow(OpportunityValueError)

    const unstructured = baseInput()
    unstructured.evidence[0]!.structured = false
    expect(() => resolveOpportunityValueRanges(unstructured)).toThrow(/structured/i)

    const future = baseInput()
    future.evidence[0]!.observedAt = '2026-08-11T00:00:00.000Z'
    expect(() => resolveOpportunityValueRanges(future)).toThrow(/after evaluation/i)

    const missing = baseInput()
    missing.assertions.ANNUAL_CATEGORY_DEMAND![0]!.evidenceRefs = ['missing']
    expect(() => resolveOpportunityValueRanges(missing)).toThrow(/missing/i)
  })

  it('treats currency and unit mismatches as contradictions rather than converting them', () => {
    const input = baseInput()
    input.evidence.push(evidence('ev-order-eur'))
    input.assertions.PROBABLE_ORDER_SIZE!.push({
      state: 'OBSERVED',
      basis: { kind: 'MONETARY', currency: 'EUR' },
      lowerBound: 45_000,
      upperBound: 75_000,
      evidenceRefs: ['ev-order-eur'],
      reason: 'A separate record is denominated in EUR.',
    })

    const result = resolveOpportunityValueRanges(input)

    expect(result.ranges.probableOrderSize.state).toBe('CONTRADICTED')
    expect(result.warnings.join(' ')).toMatch(/currency|basis/i)
  })

  it('is deterministic across irrelevant ordering and binds evidence metadata', () => {
    const first = baseInput()
    const reordered = structuredClone(first)
    reordered.evidence.reverse()
    for (const assertions of Object.values(reordered.assertions)) assertions?.reverse()

    expect(resolveOpportunityValueRanges(reordered)).toEqual(resolveOpportunityValueRanges(first))

    const changedEvidence = structuredClone(first)
    changedEvidence.evidence[0]!.confidence = 0.5
    expect(resolveOpportunityValueRanges(changedEvidence).inputFingerprint).not.toBe(
      resolveOpportunityValueRanges(first).inputFingerprint,
    )
  })

  it('uses explicit UTF-16 ordering for mixed-case and non-ASCII evidence ids', () => {
    const input = baseInput()
    input.evidence = [
      evidence('😀'),
      evidence('中'),
      evidence('é'),
      evidence('a'),
      evidence('A'),
    ]
    input.assertions = {}

    // This is the precomputed canonical input fingerprint for the required
    // UTF-16 code-unit order: A, a, é, 中, 😀.  The old localeCompare path
    // produces a different fingerprint on the same host.
    expect(resolveOpportunityValueRanges(input).inputFingerprint).toBe(
      '2209005fd7b82e2bfaad047989703165296342ab0a122ed2a5e5b86df2530f8f',
    )
  })
})
