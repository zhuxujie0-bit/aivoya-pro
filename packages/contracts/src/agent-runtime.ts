import { createHash } from 'node:crypto'

import { z } from 'zod'

import { idempotencyKeySchema } from './idempotency.js'

export const AGENT_IDS = Object.freeze([
  'xiwei',
  'guanlan',
  'lieying',
  'zhiyin',
  'zhibi',
  'shouheng',
  'feishu',
  'fupan',
] as const)

export const AGENT_SKILL_IDS = Object.freeze([
  'xiwei/extract-product-evidence',
  'xiwei/build-product-profile',
  'xiwei/prepare-product-evidence',
  'xiwei/refresh-product-profile',
  'guanlan/research-target-market',
  'guanlan/design-buyer-search',
  'guanlan/monitor-market-signals',
  'lieying/discover-buyers',
  'lieying/verify-company-identity',
  'lieying/enrich-buyer-contacts',
  'zhiyin/score-buyer-opportunity',
  'zhiyin/qualify-buyer',
  'zhiyin/form-value-hypothesis',
  'zhibi/draft-outreach-message',
  'zhibi/draft-inbox-reply',
  'zhibi/manufacturing-export-sales-messaging',
  'zhibi/revise-content',
  'shouheng/validate-claims',
  'shouheng/preflight-action',
  'shouheng/open-review-gate',
  'feishu/schedule-approved-outreach',
  'feishu/execute-channel-send',
  'feishu/monitor-channel-risk',
  'fupan/classify-outcome',
  'fupan/attribute-outcomes',
  'fupan/propose-recalibration',
] as const)

export type AgentId = (typeof AGENT_IDS)[number]
export type AgentSkillId = (typeof AGENT_SKILL_IDS)[number]

export const agentIdSchema = z.enum(AGENT_IDS)
export const agentSkillIdSchema = z.enum(AGENT_SKILL_IDS)

export { skillResultStatusSchema, type SkillResultStatus } from './jobs.js'
import { skillResultStatusSchema } from './jobs.js'

const RFC3339_MS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/

export const agentDateTimeSchema = z.string().datetime({ offset: true }).refine(
  (value) => RFC3339_MS_PATTERN.test(value),
  { message: 'must be RFC 3339 with offset and 0-3 fractional digits' },
)

export const agentOpaqueVersionSchema = z.string().trim().min(1).max(128)
export const agentSha256Schema = z.string().regex(/^[0-9a-f]{64}$/)

export const agentRunContextSchema = z.object({
  tenantId: z.string().uuid(),
  actorId: z.string().uuid(),
  agentId: agentIdSchema,
  agentRunId: z.string().uuid(),
  skillRunId: z.string().uuid(),
  productProfileVersion: agentOpaqueVersionSchema,
  productProfileFingerprint: agentSha256Schema,
  idempotencyKey: idempotencyKeySchema,
  asOf: agentDateTimeSchema,
  parentSkillRunId: z.string().uuid().optional(),
}).strict()

export type AgentRunContext = z.infer<typeof agentRunContextSchema>

export const agentReferenceKindSchema = z.enum([
  'knowledge_evidence',
  'canonical_external',
  'legacy_scoped',
  'interaction_event',
  'human_review',
])

export const agentEvidenceRefSchema = z.object({
  id: z.string().trim().min(1).max(256),
  tenantId: z.string().trim().min(1).max(128),
  referenceKind: agentReferenceKindSchema,
  sourceType: z.enum([
    'trade',
    'public_business',
    'public_web',
    'contact_provider',
    'email_verifier',
    'tenant_document',
    'human',
    'interaction_event',
  ]),
  sourceId: z.string().trim().min(1).max(256),
  claim: z.string().trim().min(1).max(10_000),
  capturedAt: agentDateTimeSchema,
  observedAt: agentDateTimeSchema.optional(),
  expiresAt: agentDateTimeSchema.optional(),
  confidence: z.number().finite().min(0).max(1),
  critical: z.boolean().optional(),
}).strict()

export type AgentEvidenceRef = z.infer<typeof agentEvidenceRefSchema>

const SENSITIVE_KEY_PATTERN = new RegExp(
  '^(' + [
    'api[-_]?key',
    'access[-_]?token',
    'refresh[-_]?token',
    'session[-_]?token',
    'private[-_]?key',
    'authorization',
    'cookie',
    'password',
    'secret',
    'credentials?',
    'prompt',
    'system[-_]?prompt',
    'provider[-_]?payload',
    'provider[-_]?response',
  ].join('|') + ')$',
  'i',
)

const SENSITIVE_KEY_SEGMENT_PATTERN = new RegExp(
  '(^|[-_])(' + [
    'api[-_]?key',
    'access[-_]?token',
    'refresh[-_]?token',
    'session[-_]?token',
    'private[-_]?key',
    'authorization',
    'cookie',
    'password',
    'secret',
    'credentials?',
    'prompt',
    'system[-_]?prompt',
    'provider[-_]?(payload|response)',
  ].join('|') + ')($|[-_])',
  'i',
)

const SENSITIVE_QUERY_KEY_PATTERN = new RegExp(
  '^(' + [
    'api[-_]?key',
    'access[-_]?token',
    'refresh[-_]?token',
    'private[-_]?key',
    'token',
    'secret',
    'password',
    'key',
    'credential',
    'credentials',
    'sig',
    'signature',
  ].join('|') + ')$',
  'i',
)

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isJsonSafe(value: unknown, seen: Set<object>): boolean {
  if (value === null) return true
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return true
    case 'number':
      return Number.isFinite(value)
    case 'object': {
      if (seen.has(value as object)) return false
      seen.add(value as object)
      if (Array.isArray(value)) {
        return value.every((entry) => isJsonSafe(entry, seen))
      }
      if (!isPlainObject(value)) return false
      return Object.values(value).every((entry) => isJsonSafe(entry, seen))
    }
    default:
      return false
  }
}

function stringCarriesSecretQuery(value: string): boolean {
  if (!value.includes('://') || !value.includes('?')) return false
  const query = value.slice(value.indexOf('?') + 1)
  for (const pair of query.split('&')) {
    const key = pair.split('=', 1)[0]
    if (key && SENSITIVE_QUERY_KEY_PATTERN.test(key)) return true
  }
  return false
}

const URL_PATTERN = /https?:\/\/\S+/gi
const AUTHORIZATION_VALUE_PATTERN = /\bauthorization\s*[=:]\s*(bearer|basic|token)\s+[^\s,;]+/gi
const SECRET_ASSIGNMENT_PATTERN = new RegExp(
  '\\b(' + [
    'api[-_]?key',
    'access[-_]?token',
    'refresh[-_]?token',
    'session[-_]?token',
    'private[-_]?key',
    'client[-_]?secret',
    'password',
    'secret',
    'token',
    'credentials?',
    // An idempotency key is not a credential, but an error message is exactly
    // what ends up in a log, and a leaked key lets someone suppress or forge the
    // retry it guards. Redacted in message text only — `idempotencyKeyHash` is a
    // legitimate artifact field, so the object-key patterns stay untouched.
    'idempotency[-_]?key',
    'provider[-_]?payload',
    'raw[-_]?provider[-_]?response',
    'raw[-_]?prompt',
    'prompt',
  ].join('|') + ')\\s*([=:])\\s*[^\\s&,;]+',
  'gi',
)

function redactSecretUrlQueries(message: string): string {
  return message.replace(URL_PATTERN, (url) => {
    const queryIndex = url.indexOf('?')
    if (queryIndex === -1) return url
    const query = url.slice(queryIndex + 1)
    const carriesSecret = query.split('&').some((pair) => {
      const key = pair.split('=', 1)[0]
      return key !== undefined && SENSITIVE_QUERY_KEY_PATTERN.test(key)
    })
    return carriesSecret ? `${url.slice(0, queryIndex)}?[redacted]` : url
  })
}

/**
 * Redacts credential material from an error message before it can enter a
 * persisted safe error or a manifest: provider URL secret queries,
 * Authorization scheme values, and key=value / key:value token, key, secret,
 * password, or prompt assignments. Ordinary business prose that merely
 * mentions words such as "token" or "prompt" is left untouched.
 */
export function sanitizeAgentErrorMessage(message: string): string {
  return redactSecretUrlQueries(message)
    .replace(AUTHORIZATION_VALUE_PATTERN, 'authorization: [redacted]')
    .replace(SECRET_ASSIGNMENT_PATTERN, (_match, key: string, separator: string) => `${key}${separator}[redacted]`)
}

function containsSensitiveChannel(value: unknown, seen: Set<object>): boolean {
  if (typeof value === 'string') return stringCarriesSecretQuery(value)
  if (typeof value !== 'object' || value === null) return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    return value.some((entry) => containsSensitiveChannel(entry, seen))
  }
  if (!isPlainObject(value)) return false
  return Object.entries(value).some(([key, entry]) =>
    SENSITIVE_KEY_PATTERN.test(key)
    || SENSITIVE_KEY_SEGMENT_PATTERN.test(key)
    || containsSensitiveChannel(entry, seen))
}

export const agentJsonObjectSchema = z.record(z.string(), z.unknown())
  .refine((value) => isJsonSafe(value, new Set()), { message: 'data must be JSON-safe' })
  .refine((value) => !containsSensitiveChannel(value, new Set()), {
    message: 'data must not carry credentials, prompts, or provider payloads',
  })

export const AGENT_SNAPSHOT_LIMIT_BYTES = 1_048_576

function agentCanonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(agentCanonicalValue)
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(source).sort().map((key) => [key, agentCanonicalValue(source[key])]),
    )
  }
  return value
}

export function agentStableStringify(value: unknown): string {
  return JSON.stringify(agentCanonicalValue(value))
}

export function computeAgentCanonicalFingerprint(value: unknown): string {
  return createHash('sha256').update(agentStableStringify(value), 'utf8').digest('hex')
}

export function computeAgentInputFingerprint(snapshot: unknown): string {
  return computeAgentCanonicalFingerprint(snapshot)
}

export function agentSerializedSizeWithin(value: unknown, limit = AGENT_SNAPSHOT_LIMIT_BYTES): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8') <= limit
  } catch {
    return false
  }
}

export const agentSkillInputSchema = z.object({
  context: agentRunContextSchema,
  data: agentJsonObjectSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).max(100),
}).strict().superRefine((input, ctx) => {
  const ids = new Set<string>()
  input.evidenceRefs.forEach((ref, index) => {
    if (ids.has(ref.id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    }
    ids.add(ref.id)
    if (ref.tenantId !== input.context.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant evidence' })
    }
  })
  if (!agentSerializedSizeWithin(input)) {
    ctx.addIssue({ code: 'custom', path: [], message: 'input exceeds the 1 MiB foundation limit' })
  }
})

export type AgentSkillInput = z.infer<typeof agentSkillInputSchema>

function normalizeAgentInstant(value: string): string {
  return new Date(value).toISOString()
}

export function toSafeAgentInputSnapshot(input: AgentSkillInput) {
  const parsed = agentSkillInputSchema.parse(input)
  const context = {
    tenantId: parsed.context.tenantId,
    actorId: parsed.context.actorId,
    agentId: parsed.context.agentId,
    productProfileVersion: parsed.context.productProfileVersion,
    productProfileFingerprint: parsed.context.productProfileFingerprint,
    asOf: normalizeAgentInstant(parsed.context.asOf),
    ...(parsed.context.parentSkillRunId ? { parentSkillRunId: parsed.context.parentSkillRunId } : {}),
  }
  const evidenceRefs = parsed.evidenceRefs
    .map((ref) => ({
      ...ref,
      capturedAt: normalizeAgentInstant(ref.capturedAt),
      ...(ref.observedAt ? { observedAt: normalizeAgentInstant(ref.observedAt) } : {}),
      ...(ref.expiresAt ? { expiresAt: normalizeAgentInstant(ref.expiresAt) } : {}),
    }))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  return { context, data: parsed.data, evidenceRefs }
}

export const agentToolErrorSchema = z.object({
  code: z.string().trim().min(1).max(64),
  message: z.string().min(1).max(2_000).transform(sanitizeAgentErrorMessage),
  retryable: z.boolean(),
  retryAfterSeconds: z.number().int().min(1).optional(),
}).strict()

export const agentSkillResultSchema = z.object({
  status: skillResultStatusSchema,
  skillId: agentSkillIdSchema,
  data: agentJsonObjectSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).max(100),
  telemetry: z.object({
    durationMs: z.number().int().min(0),
    toolCalls: z.number().int().min(0),
    modelVersion: z.string().min(1),
    promptVersion: z.string().min(1),
  }).strict(),
  nextHandoffs: z.array(agentSkillIdSchema).max(24),
  error: agentToolErrorSchema.optional(),
}).strict().superRefine((result, ctx) => {
  if (new Set(result.nextHandoffs).size !== result.nextHandoffs.length) {
    ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'duplicate handoffs' })
  }
  const evidenceIds = new Set<string>()
  result.evidenceRefs.forEach((ref, index) => {
    if (evidenceIds.has(ref.id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    }
    evidenceIds.add(ref.id)
  })
  if (result.status === 'failed' && !result.error) {
    ctx.addIssue({ code: 'custom', path: ['error'], message: 'failed results require a sanitized error' })
  }
  if ((result.status === 'completed' || result.status === 'needs_review') && result.evidenceRefs.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'terminal success states require evidence' })
  }
  if (!agentSerializedSizeWithin(result)) {
    ctx.addIssue({ code: 'custom', path: [], message: 'result exceeds the 1 MiB foundation limit' })
  }
})

export type AgentSkillResult = z.infer<typeof agentSkillResultSchema>

export function toQualificationV2EvidenceRef(ref: AgentEvidenceRef) {
  return {
    ...ref,
    referenceKind: ref.referenceKind === 'legacy_scoped' ? 'legacy_scoped' as const : 'canonical' as const,
  }
}

type ManifestEvidenceRef = {
  id: string
  tenant_id?: string
  reference_kind?: string
  source_type: string
  source_id: string
  claim: string
  captured_at: string
  observed_at?: string
  expires_at?: string
  confidence: number
  critical?: boolean
}

function toManifestEvidenceRef(ref: AgentEvidenceRef): ManifestEvidenceRef {
  return {
    id: ref.id,
    tenant_id: ref.tenantId,
    reference_kind: ref.referenceKind,
    source_type: ref.sourceType,
    source_id: ref.sourceId,
    claim: ref.claim,
    captured_at: ref.capturedAt,
    ...(ref.observedAt ? { observed_at: ref.observedAt } : {}),
    ...(ref.expiresAt ? { expires_at: ref.expiresAt } : {}),
    confidence: ref.confidence,
    ...(ref.critical !== undefined ? { critical: ref.critical } : {}),
  }
}

function fromManifestEvidenceRef(ref: z.infer<typeof manifestEvidenceRefSchema>) {
  return {
    id: ref.id,
    tenantId: ref.tenant_id,
    referenceKind: ref.reference_kind,
    sourceType: ref.source_type,
    sourceId: ref.source_id,
    claim: ref.claim,
    capturedAt: ref.captured_at,
    ...(ref.observed_at ? { observedAt: ref.observed_at } : {}),
    ...(ref.expires_at ? { expiresAt: ref.expires_at } : {}),
    confidence: ref.confidence,
    ...(ref.critical !== undefined ? { critical: ref.critical } : {}),
  }
}

const manifestRunContextSchema = z.object({
  tenant_id: z.string().min(1),
  actor_id: z.string().min(1),
  workflow_run_id: z.string().min(1),
  skill_run_id: z.string().min(1),
  product_profile_version: z.string().min(1).max(128),
  idempotency_key: z.string().min(1).max(128),
  agent_id: z.string().optional(),
  product_profile_fingerprint: z.string().optional(),
  as_of: z.string().optional(),
  parent_skill_run_id: z.string().optional(),
}).strict()

const manifestEvidenceRefSchema = z.object({
  id: z.string().min(1),
  tenant_id: z.string().optional(),
  reference_kind: z.string().optional(),
  source_type: z.string(),
  source_id: z.string(),
  claim: z.string(),
  captured_at: z.string(),
  observed_at: z.string().optional(),
  expires_at: z.string().optional(),
  confidence: z.number(),
  critical: z.boolean().optional(),
}).strict()

const manifestSkillInputSchema = z.object({
  context: manifestRunContextSchema,
  data: z.record(z.string(), z.unknown()),
  evidence_refs: z.array(manifestEvidenceRefSchema),
}).strict()

const manifestSkillResultSchema = z.object({
  status: z.string(),
  skill_id: z.string(),
  data: z.record(z.string(), z.unknown()),
  evidence_refs: z.array(manifestEvidenceRefSchema),
  telemetry: z.object({
    duration_ms: z.number(),
    tool_calls: z.number(),
    model_version: z.string(),
    prompt_version: z.string(),
  }).strict(),
  next_handoffs: z.array(z.string()),
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
    retry_after_seconds: z.number().optional(),
  }).strict().optional(),
}).strict()

export function toAgentSkillInputManifest(input: AgentSkillInput) {
  const parsed = agentSkillInputSchema.parse(input)
  return {
    context: {
      tenant_id: parsed.context.tenantId,
      actor_id: parsed.context.actorId,
      agent_id: parsed.context.agentId,
      workflow_run_id: parsed.context.agentRunId,
      skill_run_id: parsed.context.skillRunId,
      product_profile_version: parsed.context.productProfileVersion,
      product_profile_fingerprint: parsed.context.productProfileFingerprint,
      idempotency_key: parsed.context.idempotencyKey,
      as_of: parsed.context.asOf,
      ...(parsed.context.parentSkillRunId ? { parent_skill_run_id: parsed.context.parentSkillRunId } : {}),
    },
    data: parsed.data,
    evidence_refs: parsed.evidenceRefs.map(toManifestEvidenceRef),
  }
}

export function fromAgentSkillInputManifest(manifest: unknown): AgentSkillInput {
  const raw = manifestSkillInputSchema.parse(manifest)
  return agentSkillInputSchema.parse({
    context: {
      tenantId: raw.context.tenant_id,
      actorId: raw.context.actor_id,
      agentId: raw.context.agent_id,
      agentRunId: raw.context.workflow_run_id,
      skillRunId: raw.context.skill_run_id,
      productProfileVersion: raw.context.product_profile_version,
      productProfileFingerprint: raw.context.product_profile_fingerprint,
      idempotencyKey: raw.context.idempotency_key,
      asOf: raw.context.as_of,
      ...(raw.context.parent_skill_run_id ? { parentSkillRunId: raw.context.parent_skill_run_id } : {}),
    },
    data: raw.data,
    evidenceRefs: raw.evidence_refs.map(fromManifestEvidenceRef),
  })
}

export function toAgentSkillResultManifest(result: AgentSkillResult) {
  const parsed = agentSkillResultSchema.parse(result)
  return {
    status: parsed.status,
    skill_id: parsed.skillId,
    data: parsed.data,
    evidence_refs: parsed.evidenceRefs.map(toManifestEvidenceRef),
    telemetry: {
      duration_ms: parsed.telemetry.durationMs,
      tool_calls: parsed.telemetry.toolCalls,
      model_version: parsed.telemetry.modelVersion,
      prompt_version: parsed.telemetry.promptVersion,
    },
    next_handoffs: parsed.nextHandoffs,
    ...(parsed.error
      ? {
        error: {
          code: parsed.error.code,
          message: parsed.error.message,
          retryable: parsed.error.retryable,
          ...(parsed.error.retryAfterSeconds !== undefined
            ? { retry_after_seconds: parsed.error.retryAfterSeconds }
            : {}),
        },
      }
      : {}),
  }
}

export function fromAgentSkillResultManifest(manifest: unknown): AgentSkillResult {
  const raw = manifestSkillResultSchema.parse(manifest)
  return agentSkillResultSchema.parse({
    status: raw.status,
    skillId: raw.skill_id,
    data: raw.data,
    evidenceRefs: raw.evidence_refs.map(fromManifestEvidenceRef),
    telemetry: {
      durationMs: raw.telemetry.duration_ms,
      toolCalls: raw.telemetry.tool_calls,
      modelVersion: raw.telemetry.model_version,
      promptVersion: raw.telemetry.prompt_version,
    },
    nextHandoffs: raw.next_handoffs,
    ...(raw.error
      ? {
        error: {
          code: raw.error.code,
          message: raw.error.message,
          retryable: raw.error.retryable,
          ...(raw.error.retry_after_seconds !== undefined
            ? { retryAfterSeconds: raw.error.retry_after_seconds }
            : {}),
        },
      }
      : {}),
  })
}
