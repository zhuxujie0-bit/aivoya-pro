import { describe, expect, it } from 'vitest'

import {
  GUANLAN_SKILL_IDS,
  guanlanSkillInputSchema,
  guanlanSkillResultSchema,
} from '../guanlan-runtime.js'
import { buyerSearchStrategySchema, marketBriefSchema, marketSignalChangeProposalSchema } from '../market-search.js'

const evidence = {
  id: 'ev-1', tenantId: 'tenant-1', referenceKind: 'canonical_external' as const,
  sourceType: 'public_web' as const, sourceId: 'src-1', claim: 'Market signal',
  capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.8,
}

const telemetry = { durationMs: 0, toolCalls: 0, modelVersion: 'guanlan-deterministic/1', promptVersion: 'none/1' }

const monitorBrief = marketBriefSchema.parse({
  schemaVersion: 'market-brief/v1', version: 'market-brief/1.0.0', fingerprint: 'a'.repeat(64),
  tenantId: 'tenant-1', productId: 'product-1', productProfileVersion: 'seller-profile/rev-A', productProfileFingerprint: 'a'.repeat(64),
  targetGeographies: ['DE'], excludedGeographies: [], buyerArchetypes: [], applications: [], demandPatterns: [],
  vocabulary: { exactTerms: ['filter'], synonyms: [], localLanguageTerms: [], hsCodes: [] }, negativeTerms: [], disqualifiers: [],
  timingHypotheses: [], constraints: [], assumptions: [], inclusionRules: ['buyer'], exclusionRules: ['retail'],
  freshness: { capturedAt: '2026-08-09T00:00:00+00:00', maxAgeDays: 180 }, evidenceRefs: ['ev-1'],
})
const monitorStrategy = buyerSearchStrategySchema.parse({
  schemaVersion: 'buyer-search-strategy/v1', version: 'buyer-search-strategy/1.0.0', fingerprint: 'b'.repeat(64),
  tenantId: 'tenant-1', productId: 'product-1', productProfileVersion: 'seller-profile/rev-A', productProfileFingerprint: 'a'.repeat(64),
  marketBriefVersion: monitorBrief.version, marketBriefFingerprint: monitorBrief.fingerprint,
  queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: ['buyer'], exclusionRules: ['retail'], executionMode: 'EXECUTABLE',
  evidenceRequirements: { requiredTypes: ['PUBLIC_MARKET'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
  freshness: { capturedAt: '2026-08-09T00:00:00+00:00', maxAgeDays: 180 }, assumptions: [], evidenceRefs: ['ev-1'],
  budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN'],
})

describe('Guanlan runtime contracts', () => {
  it('freezes exactly the three Guanlan Skill IDs', () => {
    expect(GUANLAN_SKILL_IDS).toEqual([
      'guanlan/research-target-market',
      'guanlan/design-buyer-search',
      'guanlan/monitor-market-signals',
    ])
  })

  it('accepts an opaque printable seller profile version and lowercase evidence source type', () => {
    const input = {
      skillId: 'guanlan/research-target-market',
      tenantId: 'tenant-1', productId: 'product-1', asOf: '2026-08-10T00:00:00+00:00',
      profileVersion: 'seller-profile/rev-A', profileFingerprint: 'a'.repeat(64),
      targetGeographies: ['DE'], excludedGeographies: ['IR'], observations: [], evidenceRefs: [],
    }
    expect(guanlanSkillInputSchema.parse(input)).toMatchObject({ profileVersion: 'seller-profile/rev-A' })
    expect(guanlanSkillInputSchema.parse({ ...input, evidenceRefs: [{
      id: 'ev-1', tenantId: 'tenant-1', sourceType: 'public_web', sourceId: 'src-1',
      referenceKind: 'canonical_external', claim: 'Market signal', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.8,
    }] })).toBeTruthy()
    expect(() => guanlanSkillInputSchema.parse({ ...input, profileVersion: 'market-brief/1.0.0' })).toThrow()
    expect(() => guanlanSkillInputSchema.parse({ ...input, evidenceRefs: [{
      id: 'ev-1', tenantId: 'tenant-1', sourceType: 'PUBLIC_WEB', sourceId: 'src-1',
      referenceKind: 'canonical_external', claim: 'Market signal', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.8,
    }] })).toThrow()
  })

  it('rejects unknown fields and cross-tenant evidence', () => {
    const input = {
      skillId: 'guanlan/research-target-market', tenantId: 'tenant-1', productId: 'product-1',
      asOf: '2026-08-10T00:00:00+00:00', profileVersion: 'seller-profile/rev-A', profileFingerprint: 'a'.repeat(64),
      targetGeographies: ['DE'], excludedGeographies: [], observations: [], evidenceRefs: [],
    }
    expect(() => guanlanSkillInputSchema.parse({ ...input, extra: true })).toThrow()
    expect(() => guanlanSkillInputSchema.parse({ ...input, evidenceRefs: [{
      id: 'ev-1', tenantId: 'tenant-2', sourceType: 'public_web', sourceId: 'src-1',
      referenceKind: 'canonical_external', claim: 'Market signal', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.8,
    }] })).toThrow(/tenant/i)
    expect(() => guanlanSkillInputSchema.parse({ ...input, evidenceRefs: [evidence, evidence] })).toThrow(/duplicate/i)
  })

  it('requires every research observation evidence id to be closed over AgentEvidenceRef input', () => {
    const input = {
      skillId: 'guanlan/research-target-market',
      tenantId: 'tenant-1', productId: 'product-1', asOf: '2026-08-10T00:00:00+00:00',
      profileVersion: 'seller-profile/rev-A', profileFingerprint: 'a'.repeat(64),
      targetGeographies: ['DE'], excludedGeographies: [], evidenceRefs: [],
      observations: [{ id: 'obs-1', kind: 'buyer_archetype', values: ['DISTRIBUTOR'], state: 'CONFIRMED', reason: 'trade', evidenceRefs: ['missing'] }],
    }
    expect(() => guanlanSkillInputSchema.parse(input)).toThrow(/closed over evidenceRefs/i)
    expect(() => guanlanSkillInputSchema.parse({
      ...input,
      evidenceRefs: [evidence],
      observations: [{ ...input.observations[0], evidenceRefs: ['ev-1', 'ev-1'] }],
    })).toThrow(/duplicate observation evidence/i)
  })

  it('rejects duplicate evidence ids inside a monitor signal', () => {
    const input = {
      skillId: 'guanlan/monitor-market-signals', tenantId: 'tenant-1', productId: 'product-1', asOf: '2026-08-10T00:00:00+00:00',
      profileVersion: 'seller-profile/rev-A', profileFingerprint: 'a'.repeat(64), evidenceRefs: [evidence],
      marketBrief: monitorBrief, strategy: monitorStrategy,
      signals: [{ id: 'signal-1', signalType: 'demand', state: 'CONFIRMED', score: 0.9, baselineScore: 0.1, statement: 'changed', evidenceRefs: ['ev-1', 'ev-1'], observedAt: '2026-08-10T00:00:00+00:00' }],
      materialityPolicy: { minimumScore: 0.7 },
    }
    expect(() => guanlanSkillInputSchema.parse(input)).toThrow(/duplicate signal evidence/i)
    expect(guanlanSkillInputSchema.parse({ ...input, signals: [{ ...input.signals[0], evidenceRefs: ['ev-1'] }] })).toBeTruthy()
  })

  it('composes the shared result gate including telemetry, JSON/sensitive limits, evidence and handoff uniqueness', () => {
    const noChange = {
      skillId: 'guanlan/monitor-market-signals', status: 'completed' as const,
      data: { kind: 'no_material_change' as const, proposal: null }, evidenceRefs: [evidence],
      telemetry, nextHandoffs: [],
    }
    expect(guanlanSkillResultSchema.parse(noChange)).toMatchObject({ telemetry })
    expect(() => guanlanSkillResultSchema.parse({ ...noChange, telemetry: undefined })).toThrow()
    expect(() => guanlanSkillResultSchema.parse({ ...noChange, evidenceRefs: [] })).toThrow(/evidence/i)
    expect(() => guanlanSkillResultSchema.parse({ ...noChange, evidenceRefs: [evidence, evidence] })).toThrow(/duplicate/i)
    expect(() => guanlanSkillResultSchema.parse({ ...noChange, nextHandoffs: ['guanlan/design-buyer-search', 'guanlan/design-buyer-search'] })).toThrow(/duplicate/i)
    expect(() => guanlanSkillResultSchema.parse({ ...noChange, data: { kind: 'no_material_change', proposal: null, apiKey: 'secret' } })).toThrow(/credential|sensitive|api/i)
  })

  it('requires terminal error for failed result and forbids a proposal on no-change', () => {
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/research-target-market', status: 'failed', data: { kind: 'failed' },
      evidenceRefs: [], nextHandoffs: [], telemetry,
    })).toThrow()
    expect(guanlanSkillResultSchema.parse({
      skillId: 'guanlan/monitor-market-signals', status: 'completed',
      data: { kind: 'no_material_change', proposal: null }, evidenceRefs: [evidence], nextHandoffs: [], telemetry,
    })).toMatchObject({ status: 'completed' })
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/monitor-market-signals', status: 'completed',
      data: { kind: 'market_signal_change_proposal', proposal: { status: 'REVIEW_REQUIRED' } }, evidenceRefs: [evidence], nextHandoffs: [], telemetry,
    })).toThrow()
  })

  it('enforces skill-specific completion and handoff semantics', () => {
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/design-buyer-search', status: 'completed',
      data: { kind: 'strategy', strategy: monitorStrategy }, evidenceRefs: [evidence],
      nextHandoffs: [], telemetry,
    })).toThrow(/handoff/i)
    expect(guanlanSkillResultSchema.parse({
      skillId: 'guanlan/design-buyer-search', status: 'completed',
      data: { kind: 'strategy', strategy: monitorStrategy }, evidenceRefs: [evidence],
      nextHandoffs: ['lieying/discover-buyers'], telemetry,
    })).toMatchObject({ status: 'completed' })
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/design-buyer-search', status: 'needs_review',
      data: { kind: 'strategy_review', reasons: ['Needs adjudication.'] }, evidenceRefs: [evidence],
      nextHandoffs: ['lieying/discover-buyers'], telemetry,
    })).toThrow(/handoff/i)

    const proposal = marketSignalChangeProposalSchema.parse({
      schemaVersion: 'market-signal-change-proposal/v1',
      proposalId: 'proposal-1', status: 'REVIEW_REQUIRED', tenantId: 'tenant-1', productId: 'product-1',
      productProfileVersion: 'seller-profile/rev-A', productProfileFingerprint: 'a'.repeat(64),
      marketBriefVersion: monitorBrief.version, marketBriefFingerprint: monitorBrief.fingerprint,
      searchStrategyVersion: monitorStrategy.version, searchStrategyFingerprint: monitorStrategy.fingerprint,
      changedAssumption: { before: 'UNKNOWN', after: 'CONFIRMED', statement: 'Demand changed.' },
      affectedArtifacts: [monitorBrief.version, monitorStrategy.version], evidenceRefs: ['ev-1'],
      uncertainty: 'The signal needs human review.', recommendedAction: 'Review the strategy.', observedAt: '2026-08-10T00:00:00+00:00',
    })
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/monitor-market-signals', status: 'completed',
      data: { kind: 'market_signal_change_proposal', proposal }, evidenceRefs: [evidence], nextHandoffs: [], telemetry,
    })).toThrow(/completed|no.material/i)
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/monitor-market-signals', status: 'completed',
      data: { kind: 'no_material_change', proposal: null }, evidenceRefs: [evidence],
      nextHandoffs: ['guanlan/design-buyer-search'], telemetry,
    })).toThrow(/handoff/i)
    expect(() => guanlanSkillResultSchema.parse({
      skillId: 'guanlan/monitor-market-signals', status: 'needs_review',
      data: { kind: 'market_signal_change_proposal', proposal }, evidenceRefs: [evidence], nextHandoffs: [], telemetry,
    })).toThrow(/handoff/i)
  })
})
