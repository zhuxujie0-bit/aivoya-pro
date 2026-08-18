import { z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentOpaqueVersionSchema,
  agentSha256Schema,
  agentSkillResultSchema,
  type AgentEvidenceRef,
} from './agent-runtime.js'
import {
  buyerSearchStrategySchema,
  deduplicationKeySchema,
  marketBriefSchema,
  marketSignalChangeProposalSchema,
} from './market-search.js'

// This module intentionally owns only Guanlan's pure runtime boundary. It does
// not register a worker, provider, dispatcher, or persistence implementation.

export const GUANLAN_SKILL_IDS = Object.freeze([
  'guanlan/research-target-market',
  'guanlan/design-buyer-search',
  'guanlan/monitor-market-signals',
] as const)

export type GuanlanSkillId = typeof GUANLAN_SKILL_IDS[number]

const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(2_000)
const dateTimeSchema = z.string().datetime({ offset: true })
const profileVersionSchema = agentOpaqueVersionSchema
  .regex(/^[\x20-\x7E]+$/)
  .refine((value) => !value.startsWith('market-brief/') && !value.startsWith('buyer-search-strategy/'), {
    message: 'product profile version must remain an opaque profile identity',
  })
const evidenceIdListSchema = z.array(idSchema).max(500)
const stateSchema = z.enum(['CONFIRMED', 'UNKNOWN', 'CONTRADICTED', 'STALE'])

const evidenceRefSchema = agentEvidenceRefSchema
const marketEvidenceMetadataSchema = z.object({
  id: idSchema,
  evidenceType: textSchema,
}).strict()
export const guanlanProfileBindingSchema = z.object({
  tenantId: idSchema,
  productId: idSchema,
  profileVersion: profileVersionSchema,
  profileFingerprint: agentSha256Schema,
}).strict()

const baseInput = z.object({
  tenantId: idSchema,
  productId: idSchema,
  asOf: dateTimeSchema,
  profileVersion: profileVersionSchema,
  profileFingerprint: agentSha256Schema,
  evidenceRefs: z.array(evidenceRefSchema).max(500),
  marketEvidence: z.array(marketEvidenceMetadataSchema).max(500).default([]),
}).strict().superRefine((input, context) => {
  const ids = new Set<string>()
  input.evidenceRefs.forEach((ref, index) => {
    if (ids.has(ref.id)) context.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    ids.add(ref.id)
  })
  const metadataIds = new Set<string>()
  input.marketEvidence.forEach((entry, index) => {
    if (metadataIds.has(entry.id)) context.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'duplicate market evidence id' })
    if (!ids.has(entry.id)) context.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'market evidence id is not closed over evidenceRefs' })
    metadataIds.add(entry.id)
  })
  input.evidenceRefs.forEach((ref, index) => {
    if (ref.tenantId !== input.tenantId) {
      context.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant evidence' })
    }
  })
})

const normalizedObservationSchema = z.object({
  id: idSchema,
  kind: z.enum([
    'buyer_archetype', 'application', 'demand_pattern', 'vocabulary',
    'constraint', 'timing_hypothesis', 'disqualifier',
  ]),
  state: stateSchema,
  values: z.array(textSchema).max(500),
  reason: textSchema,
  evidenceRefs: evidenceIdListSchema,
  language: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).optional(),
  hsCodes: z.array(z.string().regex(/^\d{2,10}$/)).max(500).optional(),
  capturedAt: dateTimeSchema.optional(),
  observedAt: dateTimeSchema.optional(),
  expiresAt: dateTimeSchema.optional(),
}).strict()

const marketBriefInputSchema = baseInput.extend({
  skillId: z.literal('guanlan/research-target-market'),
  targetGeographies: z.array(textSchema).max(500),
  excludedGeographies: z.array(textSchema).max(500),
  observations: z.array(normalizedObservationSchema).max(500),
}).superRefine((input, context) => {
  const evidenceIds = new Set(input.evidenceRefs.map((ref) => ref.id))
  const observationIds = new Set<string>()
  input.observations.forEach((observation, index) => {
    if (observationIds.has(observation.id)) context.addIssue({ code: 'custom', path: ['observations', index, 'id'], message: 'duplicate observation id' })
    observationIds.add(observation.id)
    observation.evidenceRefs.forEach((id, evidenceIndex) => {
      if (observation.evidenceRefs.indexOf(id) !== evidenceIndex) {
        context.addIssue({ code: 'custom', path: ['observations', index, 'evidenceRefs', evidenceIndex], message: 'duplicate observation evidence id' })
      }
      if (!evidenceIds.has(id)) context.addIssue({ code: 'custom', path: ['observations', index, 'evidenceRefs', evidenceIndex], message: 'observation evidence is not closed over evidenceRefs' })
    })
  })
})

const designPolicySchema = z.object({
  maxResults: z.number().int().positive().max(1_000_000),
  maxProviderCalls: z.number().int().positive().max(100_000),
  maxCredits: z.number().int().nonnegative().max(100_000_000),
  freshnessWindowDays: z.number().int().nonnegative().max(3_650),
  requiredEvidenceTypes: z.array(textSchema).max(100).default([]),
  minimumEvidenceRefs: z.number().int().nonnegative().max(500).default(0),
  // Optional caller-selected company deduplication keys. When omitted the
  // compiler defaults to DOMAIN with a domainless fallback.
  deduplicationKeys: z.array(deduplicationKeySchema).min(1).max(20).optional(),
}).strict()

const designInputSchema = baseInput.extend({
  skillId: z.literal('guanlan/design-buyer-search'),
  marketBrief: marketBriefSchema,
  policy: designPolicySchema,
}).superRefine((input, context) => {
  const evidenceIds = new Set(input.evidenceRefs.map((ref) => ref.id))
  input.marketBrief.evidenceRefs.forEach((id, index) => {
    if (!evidenceIds.has(id)) context.addIssue({ code: 'custom', path: ['marketBrief', 'evidenceRefs', index], message: 'market brief evidence is not closed over evidenceRefs' })
  })
})

const normalizedSignalSchema = z.object({
  id: idSchema,
  signalType: z.enum(['demand', 'shipment_cadence', 'buyer_archetype', 'geography', 'regulation', 'channel']),
  state: stateSchema,
  score: z.number().finite().min(0).max(1),
  baselineScore: z.number().finite().min(0).max(1),
  statement: textSchema,
  evidenceRefs: evidenceIdListSchema,
  observedAt: dateTimeSchema,
  expiresAt: dateTimeSchema.optional(),
}).strict()

const monitorInputSchema = baseInput.extend({
  skillId: z.literal('guanlan/monitor-market-signals'),
  marketBrief: marketBriefSchema,
  strategy: buyerSearchStrategySchema,
  signals: z.array(normalizedSignalSchema).max(500),
  materialityPolicy: z.object({ minimumScore: z.number().finite().min(0).max(1) }).strict(),
}).superRefine((input, context) => {
  const evidenceIds = new Set(input.evidenceRefs.map((ref) => ref.id))
  const signalIds = new Set<string>()
  for (const [index, signal] of input.signals.entries()) {
    if (signalIds.has(signal.id)) context.addIssue({ code: 'custom', path: ['signals', index, 'id'], message: 'duplicate signal id' })
    signalIds.add(signal.id)
    signal.evidenceRefs.forEach((id, evidenceIndex) => {
      if (signal.evidenceRefs.indexOf(id) !== evidenceIndex) {
        context.addIssue({ code: 'custom', path: ['signals', index, 'evidenceRefs', evidenceIndex], message: 'duplicate signal evidence id' })
      }
      if (!evidenceIds.has(id)) context.addIssue({ code: 'custom', path: ['signals', index, 'evidenceRefs', evidenceIndex], message: 'signal evidence is not closed over evidenceRefs' })
    })
  }
  for (const [path, refs] of [['marketBrief', input.marketBrief.evidenceRefs], ['strategy', input.strategy.evidenceRefs]] as const) {
    refs.forEach((id, index) => {
      if (!evidenceIds.has(id)) context.addIssue({ code: 'custom', path: [path, 'evidenceRefs', index], message: `${path} evidence is not closed over evidenceRefs` })
    })
  }
  if (input.strategy.marketBriefVersion !== input.marketBrief.version || input.strategy.marketBriefFingerprint !== input.marketBrief.fingerprint) {
    context.addIssue({ code: 'custom', path: ['strategy'], message: 'strategy must bind the exact market brief version and fingerprint' })
  }
})

export const guanlanSkillInputSchema = z.discriminatedUnion('skillId', [
  marketBriefInputSchema, designInputSchema, monitorInputSchema,
])

export type GuanlanEvidenceRef = AgentEvidenceRef
export type GuanlanMarketEvidenceMetadata = z.infer<typeof marketEvidenceMetadataSchema>
export type GuanlanResearchObservation = z.infer<typeof normalizedObservationSchema>
export type GuanlanNormalizedSignal = z.infer<typeof normalizedSignalSchema>
export type GuanlanResearchInput = z.infer<typeof marketBriefInputSchema>
export type GuanlanDesignInput = z.infer<typeof designInputSchema>
export type GuanlanMonitorInput = z.infer<typeof monitorInputSchema>
export type GuanlanSkillInput = z.infer<typeof guanlanSkillInputSchema>
export type GuanlanProfileBinding = z.infer<typeof guanlanProfileBindingSchema>

const resultDataSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('market_brief'), brief: marketBriefSchema }).strict(),
  z.object({ kind: z.literal('market_brief_review'), reasons: z.array(textSchema).min(1).max(50), brief: marketBriefSchema.optional() }).strict(),
  z.object({ kind: z.literal('strategy'), strategy: buyerSearchStrategySchema }).strict(),
  z.object({ kind: z.literal('strategy_review'), reasons: z.array(textSchema).min(1).max(50), strategy: buyerSearchStrategySchema.optional() }).strict(),
  z.object({ kind: z.literal('no_material_change'), proposal: z.null() }).strict(),
  z.object({ kind: z.literal('market_signal_change_proposal'), proposal: marketSignalChangeProposalSchema }).strict(),
  z.object({ kind: z.literal('stopped'), reasonCode: z.string().regex(/^[A-Z0-9_]+$/), reasons: z.array(textSchema).min(1).max(50) }).strict(),
  z.object({ kind: z.literal('failed'), reasonCode: z.string().regex(/^[A-Z0-9_]+$/) }).strict(),
])

export const guanlanSkillResultSchema = agentSkillResultSchema.superRefine((result, context) => {
  if (!GUANLAN_SKILL_IDS.includes(result.skillId as GuanlanSkillId)) {
    context.addIssue({ code: 'custom', path: ['skillId'], message: 'skill result must belong to Guanlan' })
    return
  }
  const parsedData = resultDataSchema.safeParse(result.data)
  if (!parsedData.success) context.addIssue({ code: 'custom', path: ['data'], message: 'data does not match the exact Guanlan result contract' })
  const kind = typeof result.data.kind === 'string' ? result.data.kind : undefined
  if (result.status === 'completed' && !['market_brief', 'strategy', 'no_material_change'].includes(kind ?? '')) {
    context.addIssue({ code: 'custom', path: ['data', 'kind'], message: 'completed data must be an authoritative completed output' })
  }
  if (result.status === 'needs_review' && !['market_brief_review', 'strategy_review', 'market_signal_change_proposal'].includes(kind ?? '')) {
    context.addIssue({ code: 'custom', path: ['data', 'kind'], message: 'needs_review data must explain review state' })
  }
  if (result.status === 'stopped' && kind !== 'stopped') context.addIssue({ code: 'custom', path: ['data', 'kind'], message: 'stopped results require stopped data' })
  if (result.status === 'failed' && kind !== 'failed') context.addIssue({ code: 'custom', path: ['data', 'kind'], message: 'failed results require failed data' })
  const allowedHandoffs: Record<GuanlanSkillId, readonly string[]> = {
    'guanlan/research-target-market': ['guanlan/design-buyer-search'],
    'guanlan/design-buyer-search': ['lieying/discover-buyers'],
    'guanlan/monitor-market-signals': ['guanlan/design-buyer-search', 'fupan/propose-recalibration'],
  }
  result.nextHandoffs.forEach((handoff, index) => {
    if (!allowedHandoffs[result.skillId as GuanlanSkillId]?.includes(handoff)) context.addIssue({ code: 'custom', path: ['nextHandoffs', index], message: 'handoff is not declared Guanlan intent' })
  })

  if (result.skillId === 'guanlan/design-buyer-search') {
    if (result.status === 'completed'
      && (kind !== 'strategy'
        || result.nextHandoffs.length !== 1
        || result.nextHandoffs[0] !== 'lieying/discover-buyers')) {
      context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed design results require the exact lieying/discover-buyers handoff' })
    }
    if (result.status !== 'completed' && result.nextHandoffs.length > 0) {
      context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'design review and terminal results must not carry handoffs' })
    }
  }

  if (result.skillId === 'guanlan/monitor-market-signals') {
    if (result.status === 'completed'
      && (kind !== 'no_material_change'
        || (result.data as { proposal?: unknown }).proposal !== null
        || result.nextHandoffs.length > 0)) {
      context.addIssue({ code: 'custom', path: ['data'], message: 'completed monitor results must be no_material_change with no proposal or handoff' })
    }
    if (result.status === 'needs_review'
      && (kind !== 'market_signal_change_proposal'
        || result.nextHandoffs.length !== 2
        || result.nextHandoffs[0] !== 'guanlan/design-buyer-search'
        || result.nextHandoffs[1] !== 'fupan/propose-recalibration')) {
      context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'material monitor changes require the exact review handoffs' })
    }
    if ((result.status === 'stopped' || result.status === 'failed') && result.nextHandoffs.length > 0) {
      context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'monitor terminal results must not carry handoffs' })
    }
  }
})

export type GuanlanSkillResult = z.infer<typeof guanlanSkillResultSchema>

// Kept as a small local primitive export to avoid a dependency cycle in tests;
// consumers should import the canonical contracts through index.ts.
export type { AgentEvidenceRef }
