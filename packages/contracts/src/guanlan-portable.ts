import { z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentOpaqueVersionSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
} from './agent-runtime.js'
import { marketBriefVersionSchema } from './market-search.js'

// Guanlan's portable boundary for the file/PostgreSQL portable runtime. It
// owns only the provider-neutral research input contract: no worker,
// dispatcher, provider, or persistence registration lives here. The runtime
// skill/result contracts stay in guanlan-runtime.ts; the assembled core input
// is re-validated through guanlanSkillInputSchema by the accepted Guanlan
// core, so the closure refinements below intentionally mirror that boundary.

export const GUANLAN_PORTABLE_AGENT_ID = 'guanlan' as const
export const GUANLAN_PORTABLE_RESEARCH_SKILL_ID = 'guanlan/research-target-market' as const
export const GUANLAN_PORTABLE_CONTRACT_VERSION = 'guanlan-portable/1' as const

const dateTimeSchema = agentRunContextSchema.shape.asOf
const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(2_000)
const evidenceIdListSchema = z.array(idSchema).max(500)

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

const marketEvidenceMetadataSchema = z.object({
  id: idSchema,
  evidenceType: textSchema,
}).strict()

export const guanlanPortableResearchDataSchema = z.object({
  operation: z.literal('research-target-market'),
  productId: z.string().uuid(),
  profileArtifact: guanlanPortableProfileArtifactIdentitySchema,
  targetMarketBriefVersion: guanlanTargetMarketBriefVersionSchema,
  targetGeographies: z.array(textSchema).max(500),
  excludedGeographies: z.array(textSchema).max(500),
  observations: z.array(guanlanPortableResearchObservationSchema).max(500),
  marketEvidence: z.array(marketEvidenceMetadataSchema).max(500).default([]),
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

/**
 * Envelope-first portable skill input: the run context must belong to
 * Guanlan and the data payload must match the exact portable research input.
 */
export const guanlanPortableSkillInputSchema = agentSkillInputSchema.superRefine((input, ctx) => {
  if (input.context.agentId !== GUANLAN_PORTABLE_AGENT_ID) {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'skill input must belong to guanlan' })
    return
  }
  const parsed = guanlanPortableResearchDataSchema.safeParse(input.data)
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', path: ['data'], message: 'data does not match the guanlan portable research input' })
  }
})

export type GuanlanPortableSkillInput = z.infer<typeof guanlanPortableSkillInputSchema>
