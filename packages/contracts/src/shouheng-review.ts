import { createHash } from 'node:crypto'

import { z } from 'zod'

/**
 * Provider-neutral boundary values owned by 守衡.  These values intentionally
 * contain no provider response, credential, reviewer identity, or transport
 * operation.  They are immutable inputs/outputs for the pure review kernel.
 */

export const SHOUHENG_REVIEW_SUBJECT_SCHEMA_VERSION = 'review-subject/v1' as const
export const SHOUHENG_ACTION_PREFLIGHT_SCHEMA_VERSION = 'action-preflight/v1' as const
export const SHOUHENG_HUMAN_REVIEW_ITEM_SCHEMA_VERSION = 'human-review-item/v1' as const
export const SHOUHENG_TRUSTED_EVALUATION_SCHEMA_VERSION = 'trusted-action-preflight/v1' as const

export const SHOUHENG_CONTROL_KEYS = Object.freeze([
  'CLAIM_VALIDATION',
  'BUYER_QUALIFICATION',
  'COMPANY_IDENTITY',
  'CONTACT_CHANNEL_OWNERSHIP',
  'SUPPRESSION',
  'UNSUBSCRIBE',
  'COMPLAINT',
  'HARD_BOUNCE',
  'REPLY_STOP',
  'CONSENT',
  'ACCOUNT_HEALTH',
  'TRANSPORT_AVAILABILITY',
  'DAILY_CAP',
  'QUIET_HOURS',
  'SCHEDULE',
  'ATTACHMENTS',
  'AUDIENCE_SCOPE',
  'CHANNEL_POLICY',
] as const)

export type ShouhengControlKey = (typeof SHOUHENG_CONTROL_KEYS)[number]

export const shouhengControlKeySchema = z.enum(SHOUHENG_CONTROL_KEYS)
export const shouhengControlStateSchema = z.enum(['CURRENT', 'UNKNOWN', 'STALE', 'ERROR'])
export const shouhengControlDecisionSchema = z.enum(['ALLOW', 'BLOCK'])
export const shouhengPreflightStatusSchema = z.enum(['PASSED', 'STOPPED', 'FAILED', 'NEEDS_REVIEW'])
export const shouhengRuntimeStatusSchema = z.enum(['completed', 'stopped', 'failed', 'needs_review'])

const idSchema = z.string().trim().min(1).max(256)
const tenantIdSchema = z.string().trim().min(1).max(128)
const versionSchema = z.string().trim().min(1).max(128)
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u)
const dateTimeSchema = z.string().datetime({ offset: true }).regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u,
  'Timestamp must have zero to three fractional digits',
)
const canonicalAsOfSchema = dateTimeSchema.refine(
  (value) => new Date(value).toISOString() === value,
  'asOf must use the canonical UTC millisecond representation',
)
const actionKindSchema = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u)
const printableTextSchema = z.string().trim().min(1).max(1_000)

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record).sort(compareUtf16).map((key) => [key, canonicalValue(record[key])]),
    )
  }
  return value
}

/** JSON canonicalization uses JavaScript's UTF-16 code-unit ordering. */
export function shouhengStableStringify(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

export function shouhengSha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function shouhengCanonicalHash(value: unknown): string {
  return shouhengSha256(shouhengStableStringify(value))
}

function canonicalStringArraySchema(maximum = 500) {
  return z.array(idSchema).max(maximum).superRefine((values, context) => {
    for (let index = 1; index < values.length; index += 1) {
      if (compareUtf16(values[index - 1]!, values[index]!) >= 0) {
        context.addIssue({
          code: 'custom',
          path: [index],
          message: 'Values must be unique and sorted by UTF-16 code units',
        })
      }
    }
  })
}

const contentArtifactSchema = z.object({
  artifactId: idSchema,
  schemaVersion: versionSchema,
  version: versionSchema,
  contentFingerprint: sha256Schema,
}).strict()

const audienceSchema = z.object({
  buyerIds: canonicalStringArraySchema(1_000),
  contactIds: canonicalStringArraySchema(1_000),
}).strict().superRefine((audience, context) => {
  if (audience.buyerIds.length === 0 && audience.contactIds.length === 0) {
    context.addIssue({ code: 'custom', path: [], message: 'Audience must contain a buyer or contact identity' })
  }
})

const scheduleSchema = z.object({
  kind: z.enum(['IMMEDIATE', 'ONCE', 'WINDOW']),
  runAt: dateTimeSchema.optional(),
  timeZone: z.string().trim().min(1).max(128).optional(),
  localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u).optional(),
  isoWeekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  windowStart: dateTimeSchema.optional(),
  windowEnd: dateTimeSchema.optional(),
}).strict().superRefine((schedule, context) => {
  if (schedule.kind === 'ONCE' && schedule.runAt === undefined) {
    context.addIssue({ code: 'custom', path: ['runAt'], message: 'ONCE schedules require runAt' })
  }
  if (schedule.kind === 'WINDOW' && (schedule.windowStart === undefined || schedule.windowEnd === undefined)) {
    context.addIssue({ code: 'custom', path: ['windowStart'], message: 'WINDOW schedules require windowStart and windowEnd' })
  }
  if (schedule.windowStart && schedule.windowEnd && Date.parse(schedule.windowStart) > Date.parse(schedule.windowEnd)) {
    context.addIssue({ code: 'custom', path: ['windowStart'], message: 'windowStart must not be after windowEnd' })
  }
  if (schedule.isoWeekdays) {
    for (let index = 1; index < schedule.isoWeekdays.length; index += 1) {
      if (schedule.isoWeekdays[index - 1]! >= schedule.isoWeekdays[index]!) {
        context.addIssue({ code: 'custom', path: ['isoWeekdays', index], message: 'isoWeekdays must be unique and sorted' })
      }
    }
  }
})

const attachmentSchema = z.object({
  id: idSchema,
  version: versionSchema,
  sha256: sha256Schema,
}).strict()

function attachmentKey(value: { id: string; version: string; sha256: string }): string {
  return `${value.id}\u0000${value.version}\u0000${value.sha256}`
}

const attachmentsSchema = z.array(attachmentSchema).max(100).superRefine((values, context) => {
  for (let index = 1; index < values.length; index += 1) {
    if (compareUtf16(attachmentKey(values[index - 1]!), attachmentKey(values[index]!)) >= 0) {
      context.addIssue({ code: 'custom', path: [index], message: 'Attachments must be unique and sorted by UTF-16 code units' })
    }
  }
})

export const reviewSubjectSchema = z.object({
  schemaVersion: z.literal(SHOUHENG_REVIEW_SUBJECT_SCHEMA_VERSION),
  tenantId: tenantIdSchema,
  actionKind: actionKindSchema,
  contentArtifact: contentArtifactSchema,
  audience: audienceSchema,
  audienceHash: sha256Schema,
  channel: z.enum(['email', 'linkedin', 'whatsapp']),
  schedule: scheduleSchema,
  scheduleHash: sha256Schema,
  attachments: attachmentsSchema,
  attachmentsHash: sha256Schema,
  idempotencyKeyHash: sha256Schema,
  subjectFingerprint: sha256Schema,
}).strict().superRefine((subject, context) => {
  const audienceHash = shouhengCanonicalHash(subject.audience)
  if (subject.audienceHash !== audienceHash) {
    context.addIssue({ code: 'custom', path: ['audienceHash'], message: 'audienceHash does not match audience' })
  }
  const scheduleHash = shouhengCanonicalHash(subject.schedule)
  if (subject.scheduleHash !== scheduleHash) {
    context.addIssue({ code: 'custom', path: ['scheduleHash'], message: 'scheduleHash does not match schedule' })
  }
  const attachmentsHash = shouhengCanonicalHash(subject.attachments)
  if (subject.attachmentsHash !== attachmentsHash) {
    context.addIssue({ code: 'custom', path: ['attachmentsHash'], message: 'attachmentsHash does not match attachments' })
  }
  const withoutFingerprint = Object.fromEntries(
    Object.entries(subject).filter(([key]) => key !== 'subjectFingerprint'),
  )
  const subjectFingerprint = shouhengCanonicalHash(withoutFingerprint)
  if (subject.subjectFingerprint !== subjectFingerprint) {
    context.addIssue({ code: 'custom', path: ['subjectFingerprint'], message: 'subjectFingerprint does not match subject' })
  }
  if (shouhengStableStringify(subject).length > 1_048_576) {
    context.addIssue({ code: 'custom', path: [], message: 'review subject exceeds the UTF-16 budget' })
  }
})

export type ReviewSubject = z.infer<typeof reviewSubjectSchema>
export type ReviewSubjectContentArtifact = ReviewSubject['contentArtifact']
export type ReviewSubjectAudience = ReviewSubject['audience']
export type ReviewSubjectSchedule = ReviewSubject['schedule']
export type ReviewSubjectAttachment = ReviewSubject['attachments'][number]

const safeErrorCodeSchema = z.string().trim()
  .regex(/^[A-Z][A-Z0-9_.-]{0,63}$/u)
  .refine((value) => !/(?:PROVIDER|RAW|TOKEN|SECRET|CREDENTIAL|PAYLOAD|RESPONSE)/u.test(value), 'Error code must be sanitized and provider-neutral')
const safeErrorSummarySchema = z.string().trim().min(1).max(512).refine(
  (value) => !/(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace|at\s+\S+:\d+)/iu.test(value),
  'Error summary must be sanitized and provider-neutral',
)

const controlEvidenceRefsSchema = canonicalStringArraySchema(100)
const controlBase = { key: shouhengControlKeySchema }

const currentControlFactSchema = z.object({
  ...controlBase,
  state: z.literal('CURRENT'),
  decision: shouhengControlDecisionSchema,
  evidenceRefs: controlEvidenceRefsSchema.min(1),
  observedAt: dateTimeSchema,
  expiresAt: dateTimeSchema.optional(),
}).strict()

const unknownControlFactSchema = z.object({
  ...controlBase,
  state: z.literal('UNKNOWN'),
  evidenceRefs: controlEvidenceRefsSchema.max(0),
  reason: printableTextSchema.optional(),
}).strict()

const staleControlFactSchema = z.object({
  ...controlBase,
  state: z.literal('STALE'),
  evidenceRefs: controlEvidenceRefsSchema.min(1),
  observedAt: dateTimeSchema,
  expiresAt: dateTimeSchema,
}).strict()

const errorControlFactSchema = z.object({
  ...controlBase,
  state: z.literal('ERROR'),
  error: z.object({ code: safeErrorCodeSchema, summary: safeErrorSummarySchema }).strict(),
}).strict()

export const controlFactSchema = z.discriminatedUnion('state', [
  currentControlFactSchema,
  unknownControlFactSchema,
  staleControlFactSchema,
  errorControlFactSchema,
])

export type ControlFact = z.infer<typeof controlFactSchema>
export type ControlFactInput = ControlFact

const requiredControlsSchema = z.array(controlFactSchema).length(SHOUHENG_CONTROL_KEYS.length).superRefine((controls, context) => {
  const seen = new Set<string>()
  controls.forEach((control, index) => {
    if (seen.has(control.key)) context.addIssue({ code: 'custom', path: [index, 'key'], message: 'Duplicate control key' })
    seen.add(control.key)
  })
  SHOUHENG_CONTROL_KEYS.forEach((key) => {
    if (!seen.has(key)) context.addIssue({ code: 'custom', path: [], message: `Missing required control ${key}` })
  })
})

const statusErrorSchema = z.object({ code: safeErrorCodeSchema, summary: safeErrorSummarySchema }).strict()

export const actionPreflightSchema = z.object({
  schemaVersion: z.literal(SHOUHENG_ACTION_PREFLIGHT_SCHEMA_VERSION),
  artifactType: z.literal('action_preflight'),
  tenantId: tenantIdSchema,
  subjectFingerprint: sha256Schema,
  status: shouhengPreflightStatusSchema,
  controls: requiredControlsSchema,
  blockedControls: canonicalStringArraySchema(100),
  evidenceRefs: canonicalStringArraySchema(500),
  summary: printableTextSchema.optional(),
  error: statusErrorSchema.optional(),
  riskPolicyVersion: versionSchema.optional(),
  preflightFingerprint: sha256Schema,
}).strict().superRefine((result, context) => {
  if (result.status === 'FAILED' && !result.error) {
    context.addIssue({ code: 'custom', path: ['error'], message: 'FAILED preflights require a sanitized error' })
  }
  if (result.status !== 'FAILED' && result.error) {
    context.addIssue({ code: 'custom', path: ['error'], message: 'Only FAILED preflights may carry an error' })
  }
  if (result.status === 'PASSED' && result.blockedControls.length > 0) {
    context.addIssue({ code: 'custom', path: ['blockedControls'], message: 'PASSED preflights cannot have blocked controls' })
  }
  const withoutFingerprint = Object.fromEntries(
    Object.entries(result).filter(([key]) => key !== 'preflightFingerprint'),
  )
  const expected = shouhengCanonicalHash(withoutFingerprint)
  if (result.preflightFingerprint !== expected) {
    context.addIssue({ code: 'custom', path: ['preflightFingerprint'], message: 'preflightFingerprint does not match preflight' })
  }
})

export type ActionPreflight = z.infer<typeof actionPreflightSchema>

export const shouhengEvidenceRefSchema = z.object({
  id: idSchema,
  tenantId: tenantIdSchema,
  referenceKind: z.enum(['knowledge_evidence', 'canonical_external', 'legacy_scoped', 'interaction_event', 'human_review']).optional(),
  sourceType: z.enum(['trade', 'public_business', 'public_web', 'contact_provider', 'email_verifier', 'tenant_document', 'human', 'interaction_event']),
  sourceId: idSchema,
  claim: printableTextSchema,
  capturedAt: dateTimeSchema,
  observedAt: dateTimeSchema.optional(),
  expiresAt: dateTimeSchema.optional(),
  confidence: z.number().min(0).max(1),
  critical: z.boolean().optional(),
}).strict()

export type ShouhengEvidenceRef = z.infer<typeof shouhengEvidenceRefSchema>

const trustedReceiptEvidenceRefsSchema = z.array(shouhengEvidenceRefSchema).min(1).max(500).superRefine((refs, context) => {
  for (let index = 1; index < refs.length; index += 1) {
    if (compareUtf16(refs[index - 1]!.id, refs[index]!.id) >= 0) {
      context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Evidence refs must have unique UTF-16 sorted ids' })
    }
  }
})

export interface TrustedActionPreflightReceiptInput {
  tenantId: string
  asOf: string
  preflight: ActionPreflight
  evidenceRefs: ShouhengEvidenceRef[]
}

function trustedActionPreflightReceiptPayload(input: TrustedActionPreflightReceiptInput): Record<string, unknown> {
  return {
    schemaVersion: SHOUHENG_TRUSTED_EVALUATION_SCHEMA_VERSION,
    tenantId: input.tenantId,
    asOf: input.asOf,
    preflight: input.preflight,
    evidenceRefs: input.evidenceRefs,
  }
}

function validateTrustedReceiptLineage(
  receipt: TrustedActionPreflightReceiptInput,
  addIssue: (path: (string | number)[], message: string) => void,
): void {
  if (receipt.preflight.tenantId !== receipt.tenantId) {
    addIssue(['preflight', 'tenantId'], 'Trusted preflight tenant must match receipt tenant')
  }
  const asOf = Date.parse(receipt.asOf)
  const expectedEvidenceIds = [...new Set(receipt.preflight.controls.flatMap((control) => 'evidenceRefs' in control ? control.evidenceRefs : []))].sort(compareUtf16)
  if (expectedEvidenceIds.length !== receipt.preflight.controls.flatMap((control) => 'evidenceRefs' in control ? control.evidenceRefs : []).length) {
    addIssue(['preflight', 'controls'], 'Control evidence refs must be owned by exactly one control')
  }
  if (shouhengStableStringify(expectedEvidenceIds) !== shouhengStableStringify(receipt.preflight.evidenceRefs)) {
    addIssue(['preflight', 'evidenceRefs'], 'Preflight evidence refs must exactly equal the control evidence union')
  }
  if (shouhengStableStringify(expectedEvidenceIds) !== shouhengStableStringify(receipt.evidenceRefs.map((ref) => ref.id))) {
    addIssue(['evidenceRefs'], 'Receipt evidence refs must exactly equal the preflight evidence union')
  }
  receipt.evidenceRefs.forEach((ref, index) => {
    if (ref.tenantId !== receipt.tenantId) addIssue(['evidenceRefs', index, 'tenantId'], 'Receipt evidence tenant must match receipt tenant')
    const capturedAt = Date.parse(ref.capturedAt)
    const observedAt = ref.observedAt === undefined ? capturedAt : Date.parse(ref.observedAt)
    const expiresAt = ref.expiresAt === undefined ? undefined : Date.parse(ref.expiresAt)
    if (capturedAt > asOf || observedAt > asOf) addIssue(['evidenceRefs', index], 'Receipt evidence must not be future evidence relative to asOf')
    if (expiresAt !== undefined && expiresAt < observedAt) addIssue(['evidenceRefs', index, 'expiresAt'], 'Receipt evidence expires before it was observed')
  })
}

export const trustedActionPreflightReceiptSchema = z.object({
  schemaVersion: z.literal(SHOUHENG_TRUSTED_EVALUATION_SCHEMA_VERSION),
  receiptId: z.string().regex(/^trusted-evaluation:[a-f0-9]{64}$/u),
  receiptFingerprint: sha256Schema,
  tenantId: tenantIdSchema,
  asOf: canonicalAsOfSchema,
  preflight: actionPreflightSchema,
  evidenceRefs: trustedReceiptEvidenceRefsSchema,
}).strict().superRefine((receipt, context) => {
  validateTrustedReceiptLineage(receipt, (path, message) => context.addIssue({ code: 'custom', path, message }))
  const expectedFingerprint = shouhengCanonicalHash(trustedActionPreflightReceiptPayload(receipt))
  if (receipt.receiptFingerprint !== expectedFingerprint) {
    context.addIssue({ code: 'custom', path: ['receiptFingerprint'], message: 'Receipt fingerprint does not match its canonical payload' })
  }
  if (receipt.receiptId !== `trusted-evaluation:${expectedFingerprint}`) {
    context.addIssue({ code: 'custom', path: ['receiptId'], message: 'Receipt identity does not match its canonical payload' })
  }
})

export type TrustedActionPreflightReceipt = z.infer<typeof trustedActionPreflightReceiptSchema>

export function computeTrustedActionPreflightReceiptFingerprint(input: TrustedActionPreflightReceiptInput): string {
  const parsed = z.object({
    tenantId: tenantIdSchema,
    asOf: canonicalAsOfSchema,
    preflight: actionPreflightSchema,
    evidenceRefs: trustedReceiptEvidenceRefsSchema,
  }).strict().superRefine((value, context) => {
    validateTrustedReceiptLineage(value, (path, message) => context.addIssue({ code: 'custom', path, message }))
  }).parse(input)
  return shouhengCanonicalHash(trustedActionPreflightReceiptPayload(parsed))
}

export function createTrustedActionPreflightReceipt(input: TrustedActionPreflightReceiptInput): TrustedActionPreflightReceipt {
  const receiptFingerprint = computeTrustedActionPreflightReceiptFingerprint(input)
  return trustedActionPreflightReceiptSchema.parse({
    schemaVersion: SHOUHENG_TRUSTED_EVALUATION_SCHEMA_VERSION,
    receiptId: `trusted-evaluation:${receiptFingerprint}`,
    receiptFingerprint,
    ...input,
  })
}

export const humanReviewItemSchema = z.object({
  schemaVersion: z.literal(SHOUHENG_HUMAN_REVIEW_ITEM_SCHEMA_VERSION),
  artifactType: z.literal('human_review_item'),
  id: z.string().regex(/^review-item:[a-f0-9]{64}$/u),
  tenantId: tenantIdSchema,
  state: z.literal('PENDING'),
  subjectFingerprint: sha256Schema,
  reviewSubject: reviewSubjectSchema,
  preflightFingerprint: sha256Schema,
  trustedEvaluationFingerprint: sha256Schema,
  evidenceRefs: canonicalStringArraySchema(500),
  riskSummary: printableTextSchema.optional(),
  reviewItemFingerprint: sha256Schema,
}).strict().superRefine((item, context) => {
  if (item.reviewSubject.tenantId !== item.tenantId) {
    context.addIssue({ code: 'custom', path: ['reviewSubject', 'tenantId'], message: 'Review subject tenant must match review item tenant' })
  }
  if (item.subjectFingerprint !== item.reviewSubject.subjectFingerprint) {
    context.addIssue({ code: 'custom', path: ['subjectFingerprint'], message: 'Review item subject fingerprint mismatch' })
  }
  const withoutFingerprint = Object.fromEntries(
    Object.entries(item).filter(([key]) => key !== 'reviewItemFingerprint'),
  )
  const expected = shouhengCanonicalHash(withoutFingerprint)
  if (item.reviewItemFingerprint !== expected) {
    context.addIssue({ code: 'custom', path: ['reviewItemFingerprint'], message: 'reviewItemFingerprint does not match review item' })
  }
})

export type HumanReviewItem = z.infer<typeof humanReviewItemSchema>

const manifestScheduleSchema = z.object({
  kind: z.enum(['IMMEDIATE', 'ONCE', 'WINDOW']),
  run_at: dateTimeSchema.optional(),
  time_zone: z.string().trim().min(1).max(128).optional(),
  local_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u).optional(),
  iso_weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  window_start: dateTimeSchema.optional(),
  window_end: dateTimeSchema.optional(),
}).strict().superRefine((schedule, context) => {
  if (schedule.kind === 'ONCE' && schedule.run_at === undefined) {
    context.addIssue({ code: 'custom', path: ['run_at'], message: 'ONCE schedules require run_at' })
  }
  if (schedule.kind === 'WINDOW' && (schedule.window_start === undefined || schedule.window_end === undefined)) {
    context.addIssue({ code: 'custom', path: ['window_start'], message: 'WINDOW schedules require window_start and window_end' })
  }
  if (schedule.window_start && schedule.window_end && Date.parse(schedule.window_start) > Date.parse(schedule.window_end)) {
    context.addIssue({ code: 'custom', path: ['window_start'], message: 'window_start must not be after window_end' })
  }
  if (schedule.iso_weekdays) {
    for (let index = 1; index < schedule.iso_weekdays.length; index += 1) {
      if (schedule.iso_weekdays[index - 1]! >= schedule.iso_weekdays[index]!) {
        context.addIssue({ code: 'custom', path: ['iso_weekdays', index], message: 'iso_weekdays must be unique and sorted' })
      }
    }
  }
})

const manifestAttachmentSchema = z.object({ id: idSchema, version: versionSchema, sha256: sha256Schema }).strict()
const manifestAttachmentsSchema = z.array(manifestAttachmentSchema).max(100).superRefine((attachments, context) => {
  for (let index = 1; index < attachments.length; index += 1) {
    if (compareUtf16(attachmentKey(attachments[index - 1]!), attachmentKey(attachments[index]!)) >= 0) {
      context.addIssue({ code: 'custom', path: [index], message: 'Attachments must be unique and sorted by UTF-16 code units' })
    }
  }
})

export const reviewSubjectManifestSchema = z.object({
  schema_version: z.literal(SHOUHENG_REVIEW_SUBJECT_SCHEMA_VERSION),
  tenant_id: tenantIdSchema,
  action_kind: actionKindSchema,
  content_artifact: z.object({
    artifact_id: idSchema,
    schema_version: versionSchema,
    version: versionSchema,
    content_fingerprint: sha256Schema,
  }).strict(),
  audience: z.object({
    buyer_ids: canonicalStringArraySchema(1_000),
    contact_ids: canonicalStringArraySchema(1_000),
  }).strict(),
  audience_hash: sha256Schema,
  channel: z.enum(['email', 'linkedin', 'whatsapp']),
  schedule: manifestScheduleSchema,
  schedule_hash: sha256Schema,
  attachments: manifestAttachmentsSchema,
  attachments_hash: sha256Schema,
  idempotency_key_hash: sha256Schema,
  subject_fingerprint: sha256Schema,
}).strict()

export type ReviewSubjectManifest = z.infer<typeof reviewSubjectManifestSchema>

const controlFactManifestSchema = z.discriminatedUnion('state', [
  z.object({
    key: shouhengControlKeySchema,
    state: z.literal('CURRENT'),
    decision: shouhengControlDecisionSchema,
    evidence_refs: controlEvidenceRefsSchema.min(1),
    observed_at: dateTimeSchema,
    expires_at: dateTimeSchema.optional(),
  }).strict(),
  z.object({
    key: shouhengControlKeySchema,
    state: z.literal('UNKNOWN'),
    evidence_refs: controlEvidenceRefsSchema.max(0),
    reason: printableTextSchema.optional(),
  }).strict(),
  z.object({
    key: shouhengControlKeySchema,
    state: z.literal('STALE'),
    evidence_refs: controlEvidenceRefsSchema.min(1),
    observed_at: dateTimeSchema,
    expires_at: dateTimeSchema,
  }).strict(),
  z.object({
    key: shouhengControlKeySchema,
    state: z.literal('ERROR'),
    error: statusErrorSchema,
  }).strict(),
])

const actionPreflightManifestSchema = z.object({
  schema_version: z.literal(SHOUHENG_ACTION_PREFLIGHT_SCHEMA_VERSION),
  artifact_type: z.literal('action_preflight'),
  tenant_id: tenantIdSchema,
  subject_fingerprint: sha256Schema,
  status: shouhengPreflightStatusSchema,
  controls: z.array(controlFactManifestSchema).length(SHOUHENG_CONTROL_KEYS.length),
  blocked_controls: canonicalStringArraySchema(100),
  evidence_refs: canonicalStringArraySchema(500),
  summary: printableTextSchema.optional(),
  error: statusErrorSchema.optional(),
  risk_policy_version: versionSchema.optional(),
  preflight_fingerprint: sha256Schema,
}).strict()

export const shouhengEvidenceRefManifestSchema = z.object({
  id: idSchema,
  tenant_id: tenantIdSchema,
  reference_kind: z.enum(['knowledge_evidence', 'canonical_external', 'legacy_scoped', 'interaction_event', 'human_review']).optional(),
  source_type: z.enum(['trade', 'public_business', 'public_web', 'contact_provider', 'email_verifier', 'tenant_document', 'human', 'interaction_event']),
  source_id: idSchema,
  claim: printableTextSchema,
  captured_at: dateTimeSchema,
  observed_at: dateTimeSchema.optional(),
  expires_at: dateTimeSchema.optional(),
  confidence: z.number().min(0).max(1),
  critical: z.boolean().optional(),
}).strict()

const trustedReceiptEvidenceRefsManifestSchema = z.array(shouhengEvidenceRefManifestSchema).min(1).max(500).superRefine((refs, context) => {
  for (let index = 1; index < refs.length; index += 1) {
    if (compareUtf16(refs[index - 1]!.id, refs[index]!.id) >= 0) {
      context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Evidence refs must have unique UTF-16 sorted ids' })
    }
  }
})

export const trustedActionPreflightReceiptManifestSchema = z.object({
  schema_version: z.literal(SHOUHENG_TRUSTED_EVALUATION_SCHEMA_VERSION),
  receipt_id: z.string().regex(/^trusted-evaluation:[a-f0-9]{64}$/u),
  receipt_fingerprint: sha256Schema,
  tenant_id: tenantIdSchema,
  as_of: canonicalAsOfSchema,
  preflight: actionPreflightManifestSchema,
  evidence_refs: trustedReceiptEvidenceRefsManifestSchema,
}).strict()

export type ShouhengEvidenceRefManifest = z.infer<typeof shouhengEvidenceRefManifestSchema>
export type TrustedActionPreflightReceiptManifest = z.infer<typeof trustedActionPreflightReceiptManifestSchema>

const humanReviewItemManifestSchema = z.object({
  schema_version: z.literal(SHOUHENG_HUMAN_REVIEW_ITEM_SCHEMA_VERSION),
  artifact_type: z.literal('human_review_item'),
  id: z.string().regex(/^review-item:[a-f0-9]{64}$/u),
  tenant_id: tenantIdSchema,
  state: z.literal('PENDING'),
  subject_fingerprint: sha256Schema,
  review_subject: reviewSubjectManifestSchema,
  preflight_fingerprint: sha256Schema,
  trusted_evaluation_fingerprint: sha256Schema,
  evidence_refs: canonicalStringArraySchema(500),
  risk_summary: printableTextSchema.optional(),
  review_item_fingerprint: sha256Schema,
}).strict()

function toScheduleManifest(schedule: ReviewSubjectSchedule): ReviewSubjectManifest['schedule'] {
  return {
    kind: schedule.kind,
    ...(schedule.runAt ? { run_at: schedule.runAt } : {}),
    ...(schedule.timeZone ? { time_zone: schedule.timeZone } : {}),
    ...(schedule.localTime ? { local_time: schedule.localTime } : {}),
    ...(schedule.isoWeekdays ? { iso_weekdays: schedule.isoWeekdays } : {}),
    ...(schedule.windowStart ? { window_start: schedule.windowStart } : {}),
    ...(schedule.windowEnd ? { window_end: schedule.windowEnd } : {}),
  }
}

function fromScheduleManifest(schedule: Record<string, unknown>): ReviewSubjectSchedule {
  const raw = {
    kind: schedule.kind,
    ...(schedule.run_at !== undefined ? { runAt: schedule.run_at } : {}),
    ...(schedule.time_zone !== undefined ? { timeZone: schedule.time_zone } : {}),
    ...(schedule.local_time !== undefined ? { localTime: schedule.local_time } : {}),
    ...(schedule.iso_weekdays !== undefined ? { isoWeekdays: schedule.iso_weekdays } : {}),
    ...(schedule.window_start !== undefined ? { windowStart: schedule.window_start } : {}),
    ...(schedule.window_end !== undefined ? { windowEnd: schedule.window_end } : {}),
  }
  return reviewSubjectSchema.shape.schedule.parse(raw)
}

export function toReviewSubjectManifest(subject: ReviewSubject): ReviewSubjectManifest {
  const parsed = reviewSubjectSchema.parse(subject)
  return {
    schema_version: parsed.schemaVersion,
    tenant_id: parsed.tenantId,
    action_kind: parsed.actionKind,
    content_artifact: {
      artifact_id: parsed.contentArtifact.artifactId,
      schema_version: parsed.contentArtifact.schemaVersion,
      version: parsed.contentArtifact.version,
      content_fingerprint: parsed.contentArtifact.contentFingerprint,
    },
    audience: { buyer_ids: parsed.audience.buyerIds, contact_ids: parsed.audience.contactIds },
    audience_hash: parsed.audienceHash,
    channel: parsed.channel,
    schedule: toScheduleManifest(parsed.schedule),
    schedule_hash: parsed.scheduleHash,
    attachments: parsed.attachments,
    attachments_hash: parsed.attachmentsHash,
    idempotency_key_hash: parsed.idempotencyKeyHash,
    subject_fingerprint: parsed.subjectFingerprint,
  }
}

export function fromReviewSubjectManifest(manifest: unknown): ReviewSubject {
  const parsed = reviewSubjectManifestSchema.parse(manifest)
  return reviewSubjectSchema.parse({
    schemaVersion: parsed.schema_version,
    tenantId: parsed.tenant_id,
    actionKind: parsed.action_kind,
    contentArtifact: {
      artifactId: parsed.content_artifact.artifact_id,
      schemaVersion: parsed.content_artifact.schema_version,
      version: parsed.content_artifact.version,
      contentFingerprint: parsed.content_artifact.content_fingerprint,
    },
    audience: { buyerIds: parsed.audience.buyer_ids, contactIds: parsed.audience.contact_ids },
    audienceHash: parsed.audience_hash,
    channel: parsed.channel,
    schedule: fromScheduleManifest(parsed.schedule),
    scheduleHash: parsed.schedule_hash,
    attachments: parsed.attachments,
    attachmentsHash: parsed.attachments_hash,
    idempotencyKeyHash: parsed.idempotency_key_hash,
    subjectFingerprint: parsed.subject_fingerprint,
  })
}

export function toControlFactManifest(control: ControlFact): Record<string, unknown> {
  const parsed = controlFactSchema.parse(control)
  if (parsed.state === 'CURRENT') return {
    key: parsed.key,
    state: parsed.state,
    decision: parsed.decision,
    evidence_refs: parsed.evidenceRefs,
    observed_at: parsed.observedAt,
    ...(parsed.expiresAt ? { expires_at: parsed.expiresAt } : {}),
  }
  if (parsed.state === 'UNKNOWN') return {
    key: parsed.key,
    state: parsed.state,
    evidence_refs: [],
    ...(parsed.reason ? { reason: parsed.reason } : {}),
  }
  if (parsed.state === 'STALE') return {
    key: parsed.key,
    state: parsed.state,
    evidence_refs: parsed.evidenceRefs,
    observed_at: parsed.observedAt,
    expires_at: parsed.expiresAt,
  }
  return { key: parsed.key, state: parsed.state, error: parsed.error }
}

export function fromControlFactManifest(manifest: unknown): ControlFact {
  const raw = controlFactManifestSchema.parse(manifest)
  const common = { key: raw.key, state: raw.state }
  const state = raw.state
  const value = state === 'CURRENT'
    ? { ...common, decision: raw.decision, evidenceRefs: raw.evidence_refs, observedAt: raw.observed_at, ...(raw.expires_at !== undefined ? { expiresAt: raw.expires_at } : {}) }
    : state === 'UNKNOWN'
      ? { ...common, evidenceRefs: [], ...(raw.reason !== undefined ? { reason: raw.reason } : {}) }
      : state === 'STALE'
        ? { ...common, evidenceRefs: raw.evidence_refs, observedAt: raw.observed_at, expiresAt: raw.expires_at }
        : { ...common, error: raw.error }
  return controlFactSchema.parse(value)
}

export function toActionPreflightManifest(preflight: ActionPreflight): Record<string, unknown> {
  const parsed = actionPreflightSchema.parse(preflight)
  return {
    schema_version: parsed.schemaVersion,
    artifact_type: parsed.artifactType,
    tenant_id: parsed.tenantId,
    subject_fingerprint: parsed.subjectFingerprint,
    status: parsed.status,
    controls: parsed.controls.map(toControlFactManifest),
    blocked_controls: parsed.blockedControls,
    evidence_refs: parsed.evidenceRefs,
    ...(parsed.summary ? { summary: parsed.summary } : {}),
    ...(parsed.error ? { error: parsed.error } : {}),
    ...(parsed.riskPolicyVersion ? { risk_policy_version: parsed.riskPolicyVersion } : {}),
    preflight_fingerprint: parsed.preflightFingerprint,
  }
}

export function fromActionPreflightManifest(manifest: unknown): ActionPreflight {
  const raw = actionPreflightManifestSchema.parse(manifest)
  const controls = raw.controls.map(fromControlFactManifest)
  return actionPreflightSchema.parse({
    schemaVersion: raw.schema_version,
    artifactType: raw.artifact_type,
    tenantId: raw.tenant_id,
    subjectFingerprint: raw.subject_fingerprint,
    status: raw.status,
    controls,
    blockedControls: raw.blocked_controls,
    evidenceRefs: raw.evidence_refs,
    ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
    ...(raw.error !== undefined ? { error: raw.error } : {}),
    ...(raw.risk_policy_version !== undefined ? { riskPolicyVersion: raw.risk_policy_version } : {}),
    preflightFingerprint: raw.preflight_fingerprint,
  })
}

export function toShouhengEvidenceRefManifest(ref: ShouhengEvidenceRef): ShouhengEvidenceRefManifest {
  const parsed = shouhengEvidenceRefSchema.parse(ref)
  return {
    id: parsed.id,
    tenant_id: parsed.tenantId,
    ...(parsed.referenceKind !== undefined ? { reference_kind: parsed.referenceKind } : {}),
    source_type: parsed.sourceType,
    source_id: parsed.sourceId,
    claim: parsed.claim,
    captured_at: parsed.capturedAt,
    ...(parsed.observedAt !== undefined ? { observed_at: parsed.observedAt } : {}),
    ...(parsed.expiresAt !== undefined ? { expires_at: parsed.expiresAt } : {}),
    confidence: parsed.confidence,
    ...(parsed.critical !== undefined ? { critical: parsed.critical } : {}),
  }
}

export function fromShouhengEvidenceRefManifest(manifest: unknown): ShouhengEvidenceRef {
  const parsed = shouhengEvidenceRefManifestSchema.parse(manifest)
  return shouhengEvidenceRefSchema.parse({
    id: parsed.id,
    tenantId: parsed.tenant_id,
    ...(parsed.reference_kind !== undefined ? { referenceKind: parsed.reference_kind } : {}),
    sourceType: parsed.source_type,
    sourceId: parsed.source_id,
    claim: parsed.claim,
    capturedAt: parsed.captured_at,
    ...(parsed.observed_at !== undefined ? { observedAt: parsed.observed_at } : {}),
    ...(parsed.expires_at !== undefined ? { expiresAt: parsed.expires_at } : {}),
    confidence: parsed.confidence,
    ...(parsed.critical !== undefined ? { critical: parsed.critical } : {}),
  })
}

export function toTrustedActionPreflightReceiptManifest(receipt: TrustedActionPreflightReceipt): TrustedActionPreflightReceiptManifest {
  const parsed = trustedActionPreflightReceiptSchema.parse(receipt)
  return trustedActionPreflightReceiptManifestSchema.parse({
    schema_version: parsed.schemaVersion,
    receipt_id: parsed.receiptId,
    receipt_fingerprint: parsed.receiptFingerprint,
    tenant_id: parsed.tenantId,
    as_of: parsed.asOf,
    preflight: toActionPreflightManifest(parsed.preflight),
    evidence_refs: parsed.evidenceRefs.map(toShouhengEvidenceRefManifest),
  })
}

export function fromTrustedActionPreflightReceiptManifest(manifest: unknown): TrustedActionPreflightReceipt {
  const parsed = trustedActionPreflightReceiptManifestSchema.parse(manifest)
  return trustedActionPreflightReceiptSchema.parse({
    schemaVersion: parsed.schema_version,
    receiptId: parsed.receipt_id,
    receiptFingerprint: parsed.receipt_fingerprint,
    tenantId: parsed.tenant_id,
    asOf: parsed.as_of,
    preflight: fromActionPreflightManifest(parsed.preflight),
    evidenceRefs: parsed.evidence_refs.map(fromShouhengEvidenceRefManifest),
  })
}

export function toHumanReviewItemManifest(item: HumanReviewItem): Record<string, unknown> {
  const parsed = humanReviewItemSchema.parse(item)
  return {
    schema_version: parsed.schemaVersion,
    artifact_type: parsed.artifactType,
    id: parsed.id,
    tenant_id: parsed.tenantId,
    state: parsed.state,
    subject_fingerprint: parsed.subjectFingerprint,
    review_subject: toReviewSubjectManifest(parsed.reviewSubject),
    preflight_fingerprint: parsed.preflightFingerprint,
    trusted_evaluation_fingerprint: parsed.trustedEvaluationFingerprint,
    evidence_refs: parsed.evidenceRefs,
    ...(parsed.riskSummary ? { risk_summary: parsed.riskSummary } : {}),
    review_item_fingerprint: parsed.reviewItemFingerprint,
  }
}

export function fromHumanReviewItemManifest(manifest: unknown): HumanReviewItem {
  const raw = humanReviewItemManifestSchema.parse(manifest)
  return humanReviewItemSchema.parse({
    schemaVersion: raw.schema_version,
    artifactType: raw.artifact_type,
    id: raw.id,
    tenantId: raw.tenant_id,
    state: raw.state,
    subjectFingerprint: raw.subject_fingerprint,
    reviewSubject: fromReviewSubjectManifest(raw.review_subject),
    preflightFingerprint: raw.preflight_fingerprint,
    trustedEvaluationFingerprint: raw.trusted_evaluation_fingerprint,
    evidenceRefs: raw.evidence_refs,
    ...(raw.risk_summary !== undefined ? { riskSummary: raw.risk_summary } : {}),
    reviewItemFingerprint: raw.review_item_fingerprint,
  })
}

export function computeReviewSubjectAudienceHash(audience: ReviewSubjectAudience): string {
  return shouhengCanonicalHash(audience)
}

export function computeReviewSubjectScheduleHash(schedule: ReviewSubjectSchedule): string {
  return shouhengCanonicalHash(schedule)
}

export function computeReviewSubjectAttachmentsHash(attachments: readonly ReviewSubjectAttachment[]): string {
  return shouhengCanonicalHash(attachments)
}

export function computeReviewSubjectFingerprint(subject: Omit<ReviewSubject, 'subjectFingerprint'>): string {
  return shouhengCanonicalHash(subject)
}

export function computeActionPreflightFingerprint(preflight: Omit<ActionPreflight, 'preflightFingerprint'>): string {
  return shouhengCanonicalHash(preflight)
}

export function computeHumanReviewItemFingerprint(item: Omit<HumanReviewItem, 'reviewItemFingerprint'>): string {
  return shouhengCanonicalHash(item)
}

export const shouhengControlKeys = SHOUHENG_CONTROL_KEYS
