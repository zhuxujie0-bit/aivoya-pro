import {
  SHOUHENG_CONTROL_KEYS,
  actionPreflightSchema,
  computeTrustedActionPreflightReceiptFingerprint,
  createTrustedActionPreflightReceipt as createCanonicalTrustedActionPreflightReceipt,
  computeActionPreflightFingerprint,
  computeHumanReviewItemFingerprint,
  computeReviewSubjectAttachmentsHash,
  computeReviewSubjectAudienceHash,
  computeReviewSubjectFingerprint,
  computeReviewSubjectScheduleHash,
  controlFactSchema,
  humanReviewItemSchema,
  reviewSubjectSchema,
  shouhengCanonicalHash,
  shouhengSha256,
  shouhengStableStringify,
  trustedActionPreflightReceiptSchema,
  type ActionPreflight,
  type ControlFact,
  type HumanReviewItem,
  type ReviewSubject,
  type ReviewSubjectAttachment,
  type ReviewSubjectSchedule,
  type TrustedActionPreflightReceipt,
  type TrustedActionPreflightReceiptInput,
} from '@aivoya/contracts'

type ActionChannel = ReviewSubject['channel']

export interface CreateReviewSubjectInput {
  tenantId: string
  actionKind: string
  contentArtifact: {
    artifactId: string
    schemaVersion: string
    version: string
    contentFingerprint: string
  }
  buyerIds: string[]
  contactIds: string[]
  channel: ActionChannel
  schedule: ReviewSubjectSchedule
  attachments: ReviewSubjectAttachment[]
  idempotencyKey: string
}

export interface ReviewControlEvidenceInput {
  id: string
  tenantId: string
  observedAt: string
  expiresAt?: string
}

export interface ElevatedRiskInput {
  version: string
  reason: string
}

export interface EvaluateActionPreflightInput {
  tenantId: string
  asOf: string
  subject: ReviewSubject
  controls: ControlFact[]
  evidence: ReviewControlEvidenceInput[]
  elevatedRisk?: ElevatedRiskInput
}

/** Backward-compatible names with the exact canonical contracts receipt shape. */
export type TrustedActionPreflightEvaluation = TrustedActionPreflightReceipt
export type TrustedActionPreflightEvaluationInput = TrustedActionPreflightReceiptInput

export interface OpenHumanReviewItemInput {
  tenantId: string
  asOf: string
  subject: ReviewSubject
  preflight: ActionPreflight
  riskSummary?: string
}

export class ShouhengReviewError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShouhengReviewError'
  }
}

const SUBJECT_INPUT_KEYS = new Set([
  'tenantId', 'actionKind', 'contentArtifact', 'buyerIds', 'contactIds',
  'channel', 'schedule', 'attachments', 'idempotencyKey',
])
const CONTENT_KEYS = new Set(['artifactId', 'schemaVersion', 'version', 'contentFingerprint'])
const ATTACHMENT_KEYS = new Set(['id', 'version', 'sha256'])
const EVIDENCE_KEYS = new Set(['id', 'tenantId', 'observedAt', 'expiresAt'])
const CONTROL_KEYS = new Set(['key', 'state', 'decision', 'evidenceRefs', 'observedAt', 'expiresAt', 'reason', 'error'])
const ERROR_KEYS = new Set(['code', 'summary'])
const ELEVATED_RISK_KEYS = new Set(['version', 'reason'])
const PREFLIGHT_INPUT_KEYS = new Set(['tenantId', 'asOf', 'subject', 'controls', 'evidence', 'elevatedRisk'])
const PREFLIGHT_AUTHORITY_INPUT_KEYS = new Set(['tenantId', 'asOf', 'controls', 'evidence', 'elevatedRisk'])
const REVIEW_ITEM_INPUT_KEYS = new Set(['tenantId', 'asOf', 'subject', 'preflight', 'riskSummary'])
const PRINTABLE_IDEMPOTENCY = /^[\x20-\x7E]{1,128}$/u

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function assertKnownKeys(value: unknown, expected: ReadonlySet<string>, label: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ShouhengReviewError(`${label} must be an object`)
  }
  const unknown = Object.keys(value).filter((key) => !expected.has(key)).sort(compareUtf16)
  if (unknown.length > 0) throw new ShouhengReviewError(`${label} contains unknown fields: ${unknown.join(', ')}`)
}

function requiredText(value: unknown, label: string, maximum = 256): string {
  if (typeof value !== 'string') throw new ShouhengReviewError(`${label} must be text`)
  const normalized = value.trim()
  if (!normalized || normalized.length > maximum) throw new ShouhengReviewError(`${label} must be one to ${maximum} UTF-16 code units`)
  return normalized
}

function safeReviewSummary(value: unknown, label: string): string {
  const normalized = requiredText(value, label, 1_000)
  if (/(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace)/iu.test(normalized)) {
    throw new ShouhengReviewError(`${label} must be sanitized and provider-neutral`)
  }
  return normalized
}

function dateTime(value: unknown, label: string): Date {
  if (typeof value !== 'string') throw new ShouhengReviewError(`${label} must be an RFC 3339 timestamp`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) {
    throw new ShouhengReviewError(`${label} must be an RFC 3339 timestamp with at most millisecond precision`)
  }
  return parsed
}

function fingerprint(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) {
    throw new ShouhengReviewError(`${label} must be a lowercase SHA-256 fingerprint`)
  }
  return value
}

function normalizeSortedUnique(values: readonly string[], label: string, maximum = 1_000): string[] {
  if (!Array.isArray(values) || values.length > maximum) throw new ShouhengReviewError(`${label} exceeds its item budget`)
  const normalized = values.map((value, index) => requiredText(value, `${label}[${index}]`))
  const sorted = [...normalized].sort(compareUtf16)
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index - 1] === sorted[index]) throw new ShouhengReviewError(`${label} contains a duplicate identity: ${sorted[index]}`)
  }
  return sorted
}

function normalizeSchedule(schedule: ReviewSubjectSchedule): ReviewSubjectSchedule {
  assertKnownKeys(schedule, new Set(['kind', 'runAt', 'timeZone', 'localTime', 'isoWeekdays', 'windowStart', 'windowEnd']), 'schedule')
  const parsed = { ...schedule }
  if (parsed.isoWeekdays) parsed.isoWeekdays = [...parsed.isoWeekdays].sort((left, right) => left - right)
  return parsed
}

function attachmentKey(attachment: ReviewSubjectAttachment): string {
  return `${attachment.id}\u0000${attachment.version}\u0000${attachment.sha256}`
}

function normalizeAttachments(attachments: readonly ReviewSubjectAttachment[]): ReviewSubjectAttachment[] {
  if (!Array.isArray(attachments) || attachments.length > 100) throw new ShouhengReviewError('attachments exceed the item budget')
  const normalized = attachments.map((attachment, index) => {
    assertKnownKeys(attachment, ATTACHMENT_KEYS, `attachments[${index}]`)
    return {
      id: requiredText(attachment.id, `attachments[${index}].id`),
      version: requiredText(attachment.version, `attachments[${index}].version`, 128),
      sha256: fingerprint(attachment.sha256, `attachments[${index}].sha256`),
    }
  }).sort((left, right) => compareUtf16(attachmentKey(left), attachmentKey(right)))
  for (let index = 1; index < normalized.length; index += 1) {
    if (attachmentKey(normalized[index - 1]!) === attachmentKey(normalized[index]!)) {
      throw new ShouhengReviewError(`attachments contains a duplicate identity: ${normalized[index]!.id}`)
    }
  }
  return normalized
}

/** Build a subject once; all identity hashes are derived before it is parsed. */
export function createReviewSubject(input: CreateReviewSubjectInput): ReviewSubject {
  assertKnownKeys(input, SUBJECT_INPUT_KEYS, 'review subject')
  assertKnownKeys(input.contentArtifact, CONTENT_KEYS, 'contentArtifact')
  const tenantId = requiredText(input.tenantId, 'tenantId', 128)
  const actionKind = requiredText(input.actionKind, 'actionKind', 128)
  if (!PRINTABLE_IDEMPOTENCY.test(input.idempotencyKey)) {
    throw new ShouhengReviewError('idempotencyKey must be printable ASCII and at most 128 code units')
  }
  const contentArtifact = {
    artifactId: requiredText(input.contentArtifact.artifactId, 'contentArtifact.artifactId'),
    schemaVersion: requiredText(input.contentArtifact.schemaVersion, 'contentArtifact.schemaVersion', 128),
    version: requiredText(input.contentArtifact.version, 'contentArtifact.version', 128),
    contentFingerprint: fingerprint(input.contentArtifact.contentFingerprint, 'contentArtifact.contentFingerprint'),
  }
  const buyerIds = normalizeSortedUnique(input.buyerIds, 'buyerIds')
  const contactIds = normalizeSortedUnique(input.contactIds, 'contactIds')
  if (buyerIds.length === 0 && contactIds.length === 0) throw new ShouhengReviewError('Audience must contain a buyer or contact identity')
  const audience = { buyerIds, contactIds }
  const schedule = normalizeSchedule(input.schedule)
  const attachments = normalizeAttachments(input.attachments)
  const withoutFingerprint = {
    schemaVersion: 'review-subject/v1' as const,
    tenantId,
    actionKind,
    contentArtifact,
    audience,
    audienceHash: computeReviewSubjectAudienceHash(audience),
    channel: input.channel,
    schedule,
    scheduleHash: computeReviewSubjectScheduleHash(schedule),
    attachments,
    attachmentsHash: computeReviewSubjectAttachmentsHash(attachments),
    idempotencyKeyHash: shouhengSha256(input.idempotencyKey),
  }
  const subject = {
    ...withoutFingerprint,
    subjectFingerprint: computeReviewSubjectFingerprint(withoutFingerprint),
  }
  try {
    return reviewSubjectSchema.parse(subject)
  } catch (error) {
    throw new ShouhengReviewError(error instanceof Error ? error.message : 'Review subject is invalid')
  }
}

function normalizeEvidence(
  evidence: readonly ReviewControlEvidenceInput[],
  tenantId: string,
  asOf: Date,
): ReviewControlEvidenceInput[] {
  if (!Array.isArray(evidence) || evidence.length > 2_000) throw new ShouhengReviewError('evidence exceeds the item budget')
  const normalized = evidence.map((item, index) => {
    assertKnownKeys(item, EVIDENCE_KEYS, `evidence[${index}]`)
    const id = requiredText(item.id, `evidence[${index}].id`)
    if (item.tenantId !== tenantId) throw new ShouhengReviewError(`Evidence ${id} belongs to another tenant`)
    const observedAt = dateTime(item.observedAt, `evidence ${id} observedAt`)
    if (observedAt.getTime() > asOf.getTime()) throw new ShouhengReviewError(`Evidence ${id} is future evidence relative to asOf`)
    const expiresAt = item.expiresAt === undefined ? undefined : dateTime(item.expiresAt, `evidence ${id} expiresAt`)
    if (expiresAt && expiresAt.getTime() < observedAt.getTime()) throw new ShouhengReviewError(`Evidence ${id} expires before it was observed`)
    return { id, tenantId, observedAt: observedAt.toISOString(), ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}) }
  }).sort((left, right) => compareUtf16(left.id, right.id))
  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index - 1]!.id === normalized[index]!.id) throw new ShouhengReviewError(`Duplicate evidence id: ${normalized[index]!.id}`)
  }
  return normalized
}

function normalizeControl(control: ControlFact, evidenceById: ReadonlyMap<string, ReviewControlEvidenceInput>, asOf: Date): ControlFact {
  assertKnownKeys(control, CONTROL_KEYS, `control ${control?.key ?? 'unknown'}`)
  const parsed = controlFactSchema.safeParse(control)
  if (!parsed.success) throw new ShouhengReviewError(`Control is invalid: ${parsed.error.message}`)
  const normalized = parsed.data
  if (normalized.state === 'ERROR') {
    assertKnownKeys(normalized.error, ERROR_KEYS, `control ${normalized.key}.error`)
    return normalized
  }
  if (normalized.state === 'UNKNOWN') return normalized
  const observedAt = dateTime(normalized.observedAt, `control ${normalized.key} observedAt`)
  if (observedAt.getTime() > asOf.getTime()) throw new ShouhengReviewError(`Control ${normalized.key} is future evidence relative to asOf`)
  const referenced = normalized.evidenceRefs.map((id) => {
    const evidence = evidenceById.get(id)
    if (!evidence) throw new ShouhengReviewError(`Control ${normalized.key} references unresolved evidence ${id}`)
    return evidence
  })
  const expiredEvidence = referenced.find((item) => item.expiresAt && Date.parse(item.expiresAt) <= asOf.getTime())
  const ownExpiry = 'expiresAt' in normalized && normalized.expiresAt ? dateTime(normalized.expiresAt, `control ${normalized.key} expiresAt`) : undefined
  if (ownExpiry && ownExpiry.getTime() < observedAt.getTime()) throw new ShouhengReviewError(`Control ${normalized.key} expires before it was observed`)
  if (normalized.state === 'STALE') {
    if (!ownExpiry || ownExpiry.getTime() > asOf.getTime()) throw new ShouhengReviewError(`STALE control ${normalized.key} must be expired relative to asOf`)
    return { key: normalized.key, state: 'STALE', evidenceRefs: normalized.evidenceRefs, observedAt: observedAt.toISOString(), expiresAt: ownExpiry.toISOString() }
  }
  if (expiredEvidence || (ownExpiry && ownExpiry.getTime() <= asOf.getTime())) {
    const expiresAt = ownExpiry ?? new Date(Date.parse(expiredEvidence!.expiresAt!))
    return { key: normalized.key, state: 'STALE', evidenceRefs: normalized.evidenceRefs, observedAt: observedAt.toISOString(), expiresAt: expiresAt.toISOString() }
  }
  return {
    key: normalized.key,
    state: 'CURRENT',
    decision: normalized.decision,
    evidenceRefs: normalized.evidenceRefs,
    observedAt: observedAt.toISOString(),
    ...(ownExpiry ? { expiresAt: ownExpiry.toISOString() } : {}),
  }
}

function sortControls(controls: readonly ControlFact[]): ControlFact[] {
  return [...controls].sort((left, right) => compareUtf16(left.key, right.key))
}

interface PreflightAuthorityInput {
  tenantId: string
  asOf: string
  controls: ControlFact[]
  evidence: ReviewControlEvidenceInput[]
  elevatedRisk?: ElevatedRiskInput
}

interface NormalizedPreflightAuthority {
  tenantId: string
  asOf: string
  controls: ControlFact[]
  evidence: ReviewControlEvidenceInput[]
  elevatedRisk?: ElevatedRiskInput
}

function normalizeElevatedRisk(elevatedRisk: ElevatedRiskInput | undefined): ElevatedRiskInput | undefined {
  if (elevatedRisk === undefined) return undefined
  assertKnownKeys(elevatedRisk, ELEVATED_RISK_KEYS, 'elevatedRisk')
  return {
    version: requiredText(elevatedRisk.version, 'elevatedRisk.version', 128),
    reason: safeReviewSummary(elevatedRisk.reason, 'elevatedRisk.reason'),
  }
}

function normalizePreflightAuthority(input: PreflightAuthorityInput): NormalizedPreflightAuthority {
  assertKnownKeys(input, PREFLIGHT_AUTHORITY_INPUT_KEYS, 'preflight authority')
  const tenantId = requiredText(input.tenantId, 'preflightAuthority.tenantId', 128)
  const asOf = dateTime(input.asOf, 'preflightAuthority.asOf')
  const evidence = normalizeEvidence(input.evidence, tenantId, asOf)
  const evidenceById = new Map(evidence.map((item) => [item.id, item]))
  if (!Array.isArray(input.controls) || input.controls.length !== SHOUHENG_CONTROL_KEYS.length) {
    throw new ShouhengReviewError(`Exactly ${SHOUHENG_CONTROL_KEYS.length} required controls are expected`)
  }
  const controls = sortControls(input.controls.map((control) => normalizeControl(control, evidenceById, asOf)))
  const evidenceOwners = new Map<string, string>()
  for (const control of controls) {
    for (const evidenceId of 'evidenceRefs' in control ? control.evidenceRefs : []) {
      const previousOwner = evidenceOwners.get(evidenceId)
      if (previousOwner !== undefined && previousOwner !== control.key) {
        throw new ShouhengReviewError(`Evidence ${evidenceId} cannot be reused across controls ${previousOwner} and ${control.key}`)
      }
      evidenceOwners.set(evidenceId, control.key)
    }
  }
  const unusedEvidence = evidence.filter((item) => !evidenceOwners.has(item.id))
  if (unusedEvidence.length > 0) {
    throw new ShouhengReviewError(`Evidence must exactly equal the required control union; unused evidence: ${unusedEvidence.map((item) => item.id).join(', ')}`)
  }
  const normalizedRisk = normalizeElevatedRisk(input.elevatedRisk)
  return {
    tenantId,
    asOf: asOf.toISOString(),
    controls,
    evidence,
    ...(normalizedRisk ? { elevatedRisk: normalizedRisk } : {}),
  }
}

export function computeTrustedActionPreflightEvaluationFingerprint(input: TrustedActionPreflightEvaluationInput): string {
  return computeTrustedActionPreflightReceiptFingerprint(input)
}

/**
 * Construct a trusted receipt at the caller/read-port boundary.  The open
 * manifest never carries this object; the kernel accepts it as a separate
 * immutable argument and verifies its identity before use.
 */
export function createTrustedActionPreflightEvaluation(input: TrustedActionPreflightEvaluationInput): TrustedActionPreflightEvaluation {
  return createCanonicalTrustedActionPreflightReceipt(input)
}

function verifyTrustedActionPreflightEvaluation(input: TrustedActionPreflightEvaluation): TrustedActionPreflightEvaluation {
  const parsed = trustedActionPreflightReceiptSchema.safeParse(input)
  if (!parsed.success) throw new ShouhengReviewError(`Trusted preflight receipt is invalid: ${parsed.error.message}`)
  return parsed.data
}

export interface ShouhengPreflightAuthority {
  controls: ControlFact[]
  status: ActionPreflight['status']
  blockedControls: string[]
  evidenceRefs: string[]
  error?: { code: string; summary: string }
  riskPolicyVersion?: string
  summary: string
}

function derivePreflightAuthorityFromNormalizedControls(
  normalizedControls: readonly ControlFact[],
  elevatedRisk?: ElevatedRiskInput,
): ShouhengPreflightAuthority {
  const seen = new Set<string>()
  for (const control of normalizedControls) {
    if (seen.has(control.key)) throw new ShouhengReviewError(`Duplicate control key: ${control.key}`)
    seen.add(control.key)
  }
  const missing = SHOUHENG_CONTROL_KEYS.filter((key) => !seen.has(key))
  if (missing.length > 0) throw new ShouhengReviewError(`Missing required controls: ${missing.join(', ')}`)
  const blockedControls = normalizedControls
    .filter((control) => control.state !== 'CURRENT' || control.decision === 'BLOCK')
    .map((control) => control.key)
    .sort(compareUtf16)
  const errorControl = normalizedControls.find((control) => control.state === 'ERROR')
  const normalizedRisk = elevatedRisk === undefined
    ? undefined
    : (() => {
      assertKnownKeys(elevatedRisk, ELEVATED_RISK_KEYS, 'elevatedRisk')
      return {
        version: requiredText(elevatedRisk.version, 'elevatedRisk.version', 128),
        reason: safeReviewSummary(elevatedRisk.reason, 'elevatedRisk.reason'),
      }
    })()
  let status: ActionPreflight['status']
  if (errorControl?.state === 'ERROR') {
    status = 'FAILED'
    return {
      controls: [...normalizedControls],
      status,
      blockedControls,
      evidenceRefs: [...new Set(normalizedControls.flatMap((control) => 'evidenceRefs' in control ? control.evidenceRefs : []))].sort(compareUtf16),
      error: errorControl.error,
      summary: errorControl.error.summary,
    }
  }
  if (blockedControls.length > 0) {
    status = 'STOPPED'
    return {
      controls: [...normalizedControls],
      status,
      blockedControls,
      evidenceRefs: [...new Set(normalizedControls.flatMap((control) => 'evidenceRefs' in control ? control.evidenceRefs : []))].sort(compareUtf16),
      summary: 'Preflight stopped because one or more required controls are not current and allowed.',
    }
  }
  if (normalizedRisk !== undefined) {
    status = 'NEEDS_REVIEW'
    return {
      controls: [...normalizedControls],
      status,
      blockedControls,
      evidenceRefs: [...new Set(normalizedControls.flatMap((control) => 'evidenceRefs' in control ? control.evidenceRefs : []))].sort(compareUtf16),
      riskPolicyVersion: normalizedRisk.version,
      summary: normalizedRisk.reason,
    }
  } else status = 'PASSED'
  const evidenceRefs = [...new Set(normalizedControls.flatMap((control) => 'evidenceRefs' in control ? control.evidenceRefs : []))].sort(compareUtf16)
  return {
    controls: [...normalizedControls],
    status,
    blockedControls,
    evidenceRefs,
    summary: 'All required controls are current and allowed.',
  }
}

/** Recompute authority from the normalized artifact controls without any evidence lookup. */
export function deriveActionPreflightAuthorityFromControls(input: {
  controls: ControlFact[]
  elevatedRisk?: ElevatedRiskInput
}): ShouhengPreflightAuthority {
  assertKnownKeys(input, new Set(['controls', 'elevatedRisk']), 'normalized preflight authority')
  if (!Array.isArray(input.controls) || input.controls.length !== SHOUHENG_CONTROL_KEYS.length) {
    throw new ShouhengReviewError(`Exactly ${SHOUHENG_CONTROL_KEYS.length} required controls are expected`)
  }
  const parsedControls = input.controls.map((control, index) => {
    const parsed = controlFactSchema.safeParse(control)
    if (!parsed.success) throw new ShouhengReviewError(`Control ${index} is invalid: ${parsed.error.message}`)
    return parsed.data
  })
  return derivePreflightAuthorityFromNormalizedControls(sortControls(parsedControls), input.elevatedRisk)
}

/** Derive the sole preflight authority from normalized controls and explicit risk policy. */
export function deriveActionPreflightAuthority(input: {
  tenantId: string
  asOf: string
  controls: ControlFact[]
  evidence: ReviewControlEvidenceInput[]
  elevatedRisk?: ElevatedRiskInput
}): ShouhengPreflightAuthority {
  const normalized = normalizePreflightAuthority(input)
  return derivePreflightAuthorityFromNormalizedControls(normalized.controls, normalized.elevatedRisk)
}

/** Evaluate normalized controls without reading stores, clocks, providers, or policy sources. */
export function evaluateActionPreflight(input: EvaluateActionPreflightInput): ActionPreflight {
  assertKnownKeys(input, PREFLIGHT_INPUT_KEYS, 'action preflight')
  const tenantId = requiredText(input.tenantId, 'tenantId', 128)
  let subject: ReviewSubject
  try {
    subject = reviewSubjectSchema.parse(input.subject)
  } catch (error) {
    throw new ShouhengReviewError(`Review subject is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (subject.tenantId !== tenantId) throw new ShouhengReviewError('Review subject tenant does not match preflight tenant')
  const authority = deriveActionPreflightAuthority({
    tenantId,
    asOf: input.asOf,
    controls: input.controls,
    evidence: input.evidence,
    ...(input.elevatedRisk ? { elevatedRisk: input.elevatedRisk } : {}),
  })
  const withoutFingerprint = {
    schemaVersion: 'action-preflight/v1' as const,
    artifactType: 'action_preflight' as const,
    tenantId,
    subjectFingerprint: subject.subjectFingerprint,
    status: authority.status,
    controls: authority.controls,
    blockedControls: authority.blockedControls,
    evidenceRefs: authority.evidenceRefs,
    ...(authority.riskPolicyVersion ? { riskPolicyVersion: authority.riskPolicyVersion } : {}),
    ...(authority.error ? { error: authority.error } : {}),
    summary: authority.summary,
  }
  const result = {
    ...withoutFingerprint,
    preflightFingerprint: computeActionPreflightFingerprint(withoutFingerprint),
  }
  try {
    return actionPreflightSchema.parse(result)
  } catch (error) {
    throw new ShouhengReviewError(`Action preflight is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Create a deterministic pending item; this function never creates a decision or token. */
export function openHumanReviewItem(
  input: OpenHumanReviewItemInput,
  trustedEvaluation: TrustedActionPreflightEvaluation,
  expectedTrustedReceiptId: string,
): HumanReviewItem {
  assertKnownKeys(input, REVIEW_ITEM_INPUT_KEYS, 'human review item')
  const tenantId = requiredText(input.tenantId, 'tenantId', 128)
  dateTime(input.asOf, 'asOf')
  let subject: ReviewSubject
  try {
    subject = reviewSubjectSchema.parse(input.subject)
  } catch (error) {
    throw new ShouhengReviewError(`Review subject is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (subject.tenantId !== tenantId) throw new ShouhengReviewError('Review subject tenant does not match review item tenant')
  let verifiedTrusted: TrustedActionPreflightEvaluation
  try {
    verifiedTrusted = verifyTrustedActionPreflightEvaluation(trustedEvaluation)
  } catch (error) {
    throw new ShouhengReviewError(`Trusted preflight receipt is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (verifiedTrusted.tenantId !== tenantId) {
    throw new ShouhengReviewError('Trusted preflight receipt tenant does not match review item tenant')
  }
  const expectedReceiptId = requiredText(expectedTrustedReceiptId, 'expectedTrustedReceiptId')
  if (!/^trusted-evaluation:[a-f0-9]{64}$/u.test(expectedReceiptId)) {
    throw new ShouhengReviewError('Expected trusted receipt identity is invalid')
  }
  if (verifiedTrusted.receiptId !== expectedReceiptId) {
    throw new ShouhengReviewError('Trusted preflight receipt does not match the independently paired expected identity')
  }
  dateTime(verifiedTrusted.asOf, 'trustedReceipt.asOf')
  if (verifiedTrusted.asOf !== input.asOf) {
    throw new ShouhengReviewError('Trusted preflight receipt asOf does not exactly match review item context')
  }
  let preflight: ActionPreflight
  try {
    preflight = verifyActionPreflight(input.preflight, verifiedTrusted)
  } catch (error) {
    throw new ShouhengReviewError(`Preflight is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (preflight.tenantId !== tenantId) throw new ShouhengReviewError('Preflight tenant does not match review item tenant')
  if (preflight.subjectFingerprint !== subject.subjectFingerprint) throw new ShouhengReviewError('Preflight subject fingerprint does not match review subject')
  if (preflight.status !== 'PASSED') throw new ShouhengReviewError('A passed preflight is required before opening a review item')
  const riskSummary = input.riskSummary === undefined ? undefined : safeReviewSummary(input.riskSummary, 'riskSummary')
  const itemIdentity = {
    tenantId,
    subjectFingerprint: subject.subjectFingerprint,
    preflightFingerprint: preflight.preflightFingerprint,
    trustedEvaluationFingerprint: verifiedTrusted.receiptFingerprint,
  }
  const withoutFingerprint = {
    schemaVersion: 'human-review-item/v1' as const,
    artifactType: 'human_review_item' as const,
    id: `review-item:${shouhengCanonicalHash(itemIdentity)}` as const,
    tenantId,
    state: 'PENDING' as const,
    subjectFingerprint: subject.subjectFingerprint,
    reviewSubject: subject,
    preflightFingerprint: preflight.preflightFingerprint,
    trustedEvaluationFingerprint: verifiedTrusted.receiptFingerprint,
    evidenceRefs: preflight.evidenceRefs,
    ...(riskSummary ? { riskSummary } : {}),
  }
  const item = {
    ...withoutFingerprint,
    reviewItemFingerprint: computeHumanReviewItemFingerprint(withoutFingerprint),
  }
  try {
    return humanReviewItemSchema.parse(item)
  } catch (error) {
    throw new ShouhengReviewError(`Human review item is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function verifyReviewSubject(subject: unknown): ReviewSubject {
  const parsed = reviewSubjectSchema.safeParse(subject)
  if (!parsed.success) throw new ShouhengReviewError(`Review subject is invalid: ${parsed.error.message}`)
  return parsed.data
}

export function verifyActionPreflight(preflight: unknown, trustedEvaluation?: TrustedActionPreflightEvaluation): ActionPreflight {
  const parsed = actionPreflightSchema.safeParse(preflight)
  if (!parsed.success) throw new ShouhengReviewError(`Action preflight is invalid: ${parsed.error.message}`)
  const value = parsed.data
  let authority: ShouhengPreflightAuthority
  try {
    const verifiedTrusted = trustedEvaluation === undefined ? undefined : verifyTrustedActionPreflightEvaluation(trustedEvaluation)
    if (verifiedTrusted !== undefined && shouhengStableStringify(value) !== shouhengStableStringify(verifiedTrusted.preflight)) {
      throw new ShouhengReviewError('Submitted preflight does not exactly match the trusted receipt preflight')
    }
    authority = verifiedTrusted === undefined
      ? deriveActionPreflightAuthorityFromControls({
        controls: value.controls,
        ...(value.status === 'NEEDS_REVIEW'
          ? { elevatedRisk: { version: value.riskPolicyVersion ?? '', reason: value.summary ?? '' } }
          : {}),
      })
      : deriveActionPreflightAuthority({
        tenantId: verifiedTrusted.tenantId,
        asOf: verifiedTrusted.asOf,
        controls: verifiedTrusted.preflight.controls,
        evidence: verifiedTrusted.evidenceRefs.map((ref) => ({
          id: ref.id,
          tenantId: ref.tenantId,
          observedAt: ref.observedAt ?? ref.capturedAt,
          ...(ref.expiresAt !== undefined ? { expiresAt: ref.expiresAt } : {}),
        })),
        ...(verifiedTrusted.preflight.status === 'NEEDS_REVIEW'
          ? { elevatedRisk: {
            version: verifiedTrusted.preflight.riskPolicyVersion ?? '',
            reason: verifiedTrusted.preflight.summary ?? '',
          } }
          : {}),
      })
  } catch (error) {
    throw new ShouhengReviewError(`Action preflight authority is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
  const actualAuthority = {
    controls: value.controls,
    status: value.status,
    blockedControls: value.blockedControls,
    evidenceRefs: value.evidenceRefs,
    ...(value.error ? { error: value.error } : {}),
    ...(value.riskPolicyVersion ? { riskPolicyVersion: value.riskPolicyVersion } : {}),
    summary: value.summary,
  }
  const expectedAuthority = {
    controls: authority.controls,
    status: authority.status,
    blockedControls: authority.blockedControls,
    evidenceRefs: authority.evidenceRefs,
    ...(authority.error ? { error: authority.error } : {}),
    ...(authority.riskPolicyVersion ? { riskPolicyVersion: authority.riskPolicyVersion } : {}),
    summary: authority.summary,
  }
  if (shouhengStableStringify(actualAuthority) !== shouhengStableStringify(expectedAuthority)) {
    throw new ShouhengReviewError('Action preflight derived authority does not match its controls')
  }
  return value
}

export function verifyHumanReviewItem(item: unknown): HumanReviewItem {
  const parsed = humanReviewItemSchema.safeParse(item)
  if (!parsed.success) throw new ShouhengReviewError(`Human review item is invalid: ${parsed.error.message}`)
  return parsed.data
}
