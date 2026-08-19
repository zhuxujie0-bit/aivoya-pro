import { z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentOpaqueVersionSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
} from './agent-runtime.js'
import { buyerSearchStrategyVersionSchema, deduplicationKeySchema, marketBriefVersionSchema } from './market-search.js'

// Guanlan's portable boundary for the file/PostgreSQL portable runtime. It
// owns only the provider-neutral research input contract: no worker,
// dispatcher, provider, or persistence registration lives here. The runtime
// skill/result contracts stay in guanlan-runtime.ts; the assembled core input
// is re-validated through guanlanSkillInputSchema by the accepted Guanlan
// core, so the closure refinements below intentionally mirror that boundary.

export const GUANLAN_PORTABLE_AGENT_ID = 'guanlan' as const
export const GUANLAN_PORTABLE_RESEARCH_SKILL_ID = 'guanlan/research-target-market' as const
export const GUANLAN_PORTABLE_DESIGN_SKILL_ID = 'guanlan/design-buyer-search' as const
export const GUANLAN_PORTABLE_MONITOR_SKILL_ID = 'guanlan/monitor-market-signals' as const
export const GUANLAN_PORTABLE_CONTRACT_VERSION = 'guanlan-portable/1' as const

const dateTimeSchema = agentRunContextSchema.shape.asOf
const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(2_000)
const evidenceIdListSchema = z.array(idSchema).max(500)

/**
 * Strategy versions are caller-owned identities. They use a disjoint
 * namespace, reject raw boundary whitespace/control characters, and are
 * intentionally not transformed or constrained to SemVer so a caller's exact
 * version bytes survive the core, artifact, and domain layers.
 */
export const guanlanTargetBuyerSearchStrategyVersionSchema = buyerSearchStrategyVersionSchema

export type GuanlanTargetBuyerSearchStrategyVersion = z.infer<typeof guanlanTargetBuyerSearchStrategyVersionSchema>

/**
 * The bounded, opaque market-brief output version. It is always an explicit
 * caller-supplied input — never derived from wall time, fingerprints, random
 * ids, or database state. This is exactly the shared MarketBrief domain
 * version schema (one validator, two names) so the portable input contract
 * and the domain artifact contract can never drift apart: empty,
 * whitespace-only, control characters, versions over 128 characters, and
 * reserved non-brief artifact namespaces are rejected; every other printable
 * value stays opaque.
 */
export const guanlanTargetMarketBriefVersionSchema = marketBriefVersionSchema

export type GuanlanTargetMarketBriefVersion = z.infer<typeof guanlanTargetMarketBriefVersionSchema>

/**
 * The full PortableArtifactIdentity of the completed Xiwei profile artifact
 * the research run consumes. Every field is required so the portable read
 * ports can verify the declared artifact byte-exactly; the exact artifact
 * type and schema version are verified by the portable module, not widened
 * here into a business assumption.
 */
export const guanlanPortableProfileArtifactIdentitySchema = z.object({
  artifactId: z.string().trim().min(1).max(256),
  artifactType: z.string().trim().min(1).max(128),
  schemaVersion: z.string().trim().min(1).max(128),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: z.string().uuid(),
}).strict()

export type GuanlanPortableProfileArtifactIdentity = z.infer<typeof guanlanPortableProfileArtifactIdentitySchema>

const portableArtifactIdentityShape = {
  artifactId: z.string().trim().min(1).max(256),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: z.string().uuid(),
} as const

/** Full identity of a completed market brief read through the Portable port. */
export const guanlanPortableMarketBriefArtifactIdentitySchema = z.object({
  ...portableArtifactIdentityShape,
  artifactType: z.literal('market_brief'),
  schemaVersion: z.literal('market-brief/v1'),
  version: guanlanTargetMarketBriefVersionSchema,
}).strict()

export type GuanlanPortableMarketBriefArtifactIdentity = z.infer<typeof guanlanPortableMarketBriefArtifactIdentitySchema>

/** Full identity of a completed buyer-search strategy read through the Portable port. */
export const guanlanPortableStrategyArtifactIdentitySchema = z.object({
  ...portableArtifactIdentityShape,
  artifactType: z.literal('buyer_search_strategy'),
  schemaVersion: z.literal('buyer-search-strategy/v1'),
  version: guanlanTargetBuyerSearchStrategyVersionSchema,
}).strict()

export type GuanlanPortableStrategyArtifactIdentity = z.infer<typeof guanlanPortableStrategyArtifactIdentitySchema>

/**
 * A normalized, provider-neutral research observation. Raw vendor payloads
 * and live research results never cross this boundary.
 */
export const guanlanPortableResearchObservationSchema = z.object({
  id: idSchema,
  kind: z.enum([
    'buyer_archetype', 'application', 'demand_pattern', 'vocabulary',
    'constraint', 'timing_hypothesis', 'disqualifier',
  ]),
  state: z.enum(['CONFIRMED', 'UNKNOWN', 'CONTRADICTED', 'STALE']),
  values: z.array(textSchema).max(500),
  reason: textSchema,
  evidenceRefs: evidenceIdListSchema,
  language: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).optional(),
  hsCodes: z.array(z.string().regex(/^\d{2,10}$/)).max(500).optional(),
  capturedAt: dateTimeSchema.optional(),
  observedAt: dateTimeSchema.optional(),
  expiresAt: dateTimeSchema.optional(),
}).strict()

export type GuanlanPortableResearchObservation = z.infer<typeof guanlanPortableResearchObservationSchema>

export const guanlanPortableMarketEvidenceMetadataSchema = z.object({
  id: idSchema,
  evidenceType: textSchema,
}).strict()

export type GuanlanPortableMarketEvidenceMetadata = z.infer<typeof guanlanPortableMarketEvidenceMetadataSchema>

export const guanlanPortableResearchDataSchema = z.object({
  operation: z.literal('research-target-market'),
  productId: z.string().uuid(),
  profileArtifact: guanlanPortableProfileArtifactIdentitySchema,
  targetMarketBriefVersion: guanlanTargetMarketBriefVersionSchema,
  targetGeographies: z.array(textSchema).max(500),
  excludedGeographies: z.array(textSchema).max(500),
  observations: z.array(guanlanPortableResearchObservationSchema).max(500),
  marketEvidence: z.array(guanlanPortableMarketEvidenceMetadataSchema).max(500).default([]),
  evidenceRefs: z.array(agentEvidenceRefSchema).max(500),
}).strict().superRefine((data, ctx) => {
  // Tenant binding of evidence is enforced against the run context by the
  // assembled core input (guanlanSkillInputSchema), not against the artifact
  // identity — the portable module must see cross-tenant identity drift to
  // fail closed at the business boundary.
  const evidenceIds = new Set<string>()
  data.evidenceRefs.forEach((ref, index) => {
    if (evidenceIds.has(ref.id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    }
    evidenceIds.add(ref.id)
  })
  const observationIds = new Set<string>()
  data.observations.forEach((observation, index) => {
    if (observationIds.has(observation.id)) {
      ctx.addIssue({ code: 'custom', path: ['observations', index, 'id'], message: 'duplicate observation id' })
    }
    observationIds.add(observation.id)
    observation.evidenceRefs.forEach((id, evidenceIndex) => {
      if (observation.evidenceRefs.indexOf(id) !== evidenceIndex) {
        ctx.addIssue({
          code: 'custom',
          path: ['observations', index, 'evidenceRefs', evidenceIndex],
          message: 'duplicate observation evidence id',
        })
      }
      if (!evidenceIds.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['observations', index, 'evidenceRefs', evidenceIndex],
          message: 'observation evidence is not closed over evidenceRefs',
        })
      }
    })
  })
  const metadataIds = new Set<string>()
  data.marketEvidence.forEach((entry, index) => {
    if (metadataIds.has(entry.id)) {
      ctx.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'duplicate market evidence id' })
    }
    if (!evidenceIds.has(entry.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['marketEvidence', index, 'id'],
        message: 'market evidence id is not closed over evidenceRefs',
      })
    }
    metadataIds.add(entry.id)
  })
})

export type GuanlanPortableResearchData = z.infer<typeof guanlanPortableResearchDataSchema>

const designPolicySchema = z.object({
  maxResults: z.number().int().positive().max(1_000_000),
  maxProviderCalls: z.number().int().positive().max(100_000),
  maxCredits: z.number().int().nonnegative().max(100_000_000),
  freshnessWindowDays: z.number().int().nonnegative().max(3_650),
  requiredEvidenceTypes: z.array(textSchema).max(100).default([]),
  minimumEvidenceRefs: z.number().int().nonnegative().max(500).default(0),
  // Kept in exact parity with the runtime design policy in
  // guanlan-runtime.ts so file/PostgreSQL inputs accept the same shape.
  deduplicationKeys: z.array(deduplicationKeySchema).min(1).max(20).optional(),
}).strict()

export const guanlanPortableDesignDataSchema = z.object({
  operation: z.literal('design-buyer-search'),
  productId: z.string().uuid(),
  profileArtifact: guanlanPortableProfileArtifactIdentitySchema,
  marketBriefArtifact: guanlanPortableMarketBriefArtifactIdentitySchema,
  targetBuyerSearchStrategyVersion: guanlanTargetBuyerSearchStrategyVersionSchema,
  policy: designPolicySchema,
  marketEvidence: z.array(guanlanPortableMarketEvidenceMetadataSchema).max(500),
  evidenceRefs: z.array(agentEvidenceRefSchema).max(500),
}).strict().superRefine((data, ctx) => {
  const evidenceIds = new Set<string>()
  data.evidenceRefs.forEach((ref, index) => {
    if (evidenceIds.has(ref.id)) ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    evidenceIds.add(ref.id)
  })
  const metadataIds = new Set<string>()
  data.marketEvidence.forEach((entry, index) => {
    if (metadataIds.has(entry.id)) ctx.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'duplicate market evidence id' })
    if (!evidenceIds.has(entry.id)) ctx.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'market evidence id is not closed over evidenceRefs' })
    metadataIds.add(entry.id)
  })
})

export type GuanlanPortableDesignData = z.infer<typeof guanlanPortableDesignDataSchema>

export const guanlanPortableNormalizedSignalSchema = z.object({
  id: idSchema,
  signalType: z.enum(['demand', 'shipment_cadence', 'buyer_archetype', 'geography', 'regulation', 'channel']),
  state: z.enum(['CONFIRMED', 'UNKNOWN', 'CONTRADICTED', 'STALE']),
  score: z.number().finite().min(0).max(1),
  baselineScore: z.number().finite().min(0).max(1),
  statement: textSchema,
  evidenceRefs: evidenceIdListSchema,
  observedAt: dateTimeSchema,
  expiresAt: dateTimeSchema.optional(),
}).strict()

export type GuanlanPortableNormalizedSignal = z.infer<typeof guanlanPortableNormalizedSignalSchema>

export const guanlanPortableMonitorDataSchema = z.object({
  operation: z.literal('monitor-market-signals'),
  productId: z.string().uuid(),
  profileArtifact: guanlanPortableProfileArtifactIdentitySchema,
  marketBriefArtifact: guanlanPortableMarketBriefArtifactIdentitySchema,
  strategyArtifact: guanlanPortableStrategyArtifactIdentitySchema,
  signals: z.array(guanlanPortableNormalizedSignalSchema).max(500),
  materialityPolicy: z.object({ minimumScore: z.number().finite().min(0).max(1) }).strict(),
  marketEvidence: z.array(guanlanPortableMarketEvidenceMetadataSchema).max(500),
  evidenceRefs: z.array(agentEvidenceRefSchema).max(500),
}).strict().superRefine((data, ctx) => {
  const evidenceIds = new Set<string>()
  data.evidenceRefs.forEach((ref, index) => {
    if (evidenceIds.has(ref.id)) ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    evidenceIds.add(ref.id)
  })
  const signalIds = new Set<string>()
  data.signals.forEach((signal, index) => {
    if (signalIds.has(signal.id)) ctx.addIssue({ code: 'custom', path: ['signals', index, 'id'], message: 'duplicate signal id' })
    signalIds.add(signal.id)
    signal.evidenceRefs.forEach((id, evidenceIndex) => {
      if (signal.evidenceRefs.indexOf(id) !== evidenceIndex) ctx.addIssue({ code: 'custom', path: ['signals', index, 'evidenceRefs', evidenceIndex], message: 'duplicate signal evidence id' })
      if (!evidenceIds.has(id)) ctx.addIssue({ code: 'custom', path: ['signals', index, 'evidenceRefs', evidenceIndex], message: 'signal evidence is not closed over evidenceRefs' })
    })
  })
  const metadataIds = new Set<string>()
  data.marketEvidence.forEach((entry, index) => {
    if (metadataIds.has(entry.id)) ctx.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'duplicate market evidence id' })
    if (!evidenceIds.has(entry.id)) ctx.addIssue({ code: 'custom', path: ['marketEvidence', index, 'id'], message: 'market evidence id is not closed over evidenceRefs' })
    metadataIds.add(entry.id)
  })
})

export type GuanlanPortableMonitorData = z.infer<typeof guanlanPortableMonitorDataSchema>

export const guanlanPortableDataSchema = z.discriminatedUnion('operation', [
  guanlanPortableResearchDataSchema,
  guanlanPortableDesignDataSchema,
  guanlanPortableMonitorDataSchema,
])

export type GuanlanPortableData = z.infer<typeof guanlanPortableDataSchema>

/**
 * Envelope-first portable skill input: the run context must belong to
 * Guanlan and the data payload must match exactly one of the three portable
 * Skill inputs. Research remains unchanged; design and monitor are strict
 * additions to the discriminated operation union.
 */
export const guanlanPortableSkillInputSchema = agentSkillInputSchema.superRefine((input, ctx) => {
  if (input.context.agentId !== GUANLAN_PORTABLE_AGENT_ID) {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'skill input must belong to guanlan' })
    return
  }
  const parsed = guanlanPortableDataSchema.safeParse(input.data)
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', path: ['data'], message: 'data does not match a Guanlan portable Skill input' })
  }
})

export type GuanlanPortableSkillInput = z.infer<typeof guanlanPortableSkillInputSchema>
