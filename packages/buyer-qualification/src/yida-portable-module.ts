import { isDeepStrictEqual } from 'node:util'

import {
  agentSha256Schema,
  computeAgentCanonicalFingerprint,
  feishuRiskKernelInputSchema,
  sanitizeAgentErrorMessage,
  type AgentEvidenceRef,
  type AgentSkillId,
  type AgentSkillInput,
  type FeishuApprovalBoundRequest,
  type FeishuLifecycleCommand,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableExecutionContext,
  type PortableModuleInvocation,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentDomainMutation,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import {
  reduceFeishuRisk,
  reduceFeishuSendLifecycle,
} from '@aivoya/outreach-execution-core'
import { z } from 'zod'

export const YIDA_PORTABLE_MODULE_VERSION = 'yida-portable-module/1' as const
export const YIDA_PORTABLE_SKILL_IDS = Object.freeze([
  'feishu/schedule-approved-outreach',
  'feishu/execute-channel-send',
  'feishu/monitor-channel-risk',
] as const)

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'yida-fake-transport/1',
  promptVersion: 'none/1',
} as const

const idSchema = z.string().trim().min(1).max(256)
const canonicalInstantSchema = z.string()
  .datetime({ offset: true })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'must be canonical UTC milliseconds')
const semverSchema = z.string().regex(/^\d+\.\d+\.\d+$/)
const channelSchema = z.enum(['email', 'linkedin', 'whatsapp'])
const guardFactSchema = z.object({
  state: z.enum(['CURRENT_CLEAR', 'CURRENT_BLOCKED', 'UNKNOWN', 'STALE']),
  evidence_id: idSchema,
}).strict()

const reviewTokenSchema = z.object({
  review_id: idSchema,
  approved_by: idSchema,
  approved_at: z.string().datetime({ offset: true }),
  expires_at: z.string().datetime({ offset: true }).optional(),
  content_version: semverSchema,
  audience_hash: z.string().min(8),
  channel: channelSchema,
  schedule_hash: z.string().min(8),
  idempotency_key: agentSha256Schema,
  revoked_at: z.string().datetime({ offset: true }).optional(),
}).strict()

const boundActionSchema = z.object({
  content_version: semverSchema,
  content_fingerprint: agentSha256Schema,
  audience_hash: z.string().min(8),
  channel: channelSchema,
  schedule_hash: z.string().min(8),
  sender_account_id: idSchema,
  reply_to_hash: agentSha256Schema,
  attachment_set_hash: agentSha256Schema,
  rendering_fingerprint: agentSha256Schema,
  recipient_id: idSchema,
  sequence_id: idSchema,
  scheduled_at: canonicalInstantSchema,
}).strict()

const commonGuardsSchema = z.object({
  suppression: guardFactSchema,
  reply_stop: guardFactSchema,
  account_health: guardFactSchema,
  channel_availability: guardFactSchema,
  quota: guardFactSchema,
  quiet_hours: guardFactSchema,
}).strict()

const executionGuardsSchema = commonGuardsSchema.extend({
  job_lease: guardFactSchema,
}).strict()

const scheduledJobSchema = z.object({
  schemaVersion: z.literal('yida-scheduled-outreach-job/v1'),
  jobId: idSchema,
  requestedJobId: idSchema,
  tenantId: z.string().uuid(),
  approvalId: idSchema,
  approvalBindingFingerprint: agentSha256Schema,
  idempotencyKeyHash: agentSha256Schema,
  requestFingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  audienceFingerprint: agentSha256Schema,
  channel: channelSchema,
  scheduleFingerprint: agentSha256Schema,
  attachmentSetFingerprint: agentSha256Schema,
  senderAccountId: idSchema,
  recipientId: idSchema,
  sequenceId: idSchema,
  scheduledAt: canonicalInstantSchema,
  state: z.literal('scheduled'),
  transportMode: z.literal('fake'),
}).strict()

const scheduleDataSchema = z.object({
  job_id: idSchema,
  review_token: reviewTokenSchema,
  approved_action: boundActionSchema,
  actual_action: boundActionSchema,
  guard_state: commonGuardsSchema,
}).strict()

const executeDataSchema = z.object({
  job_id: idSchema,
  review_token: reviewTokenSchema,
  approved_action: boundActionSchema,
  actual_action: boundActionSchema,
  guard_state: executionGuardsSchema,
  scheduled_job: scheduledJobSchema,
  fake_outcome: z.enum(['accepted', 'failed']).default('accepted'),
}).strict()

const monitorDataSchema = z.object({
  risk_input: feishuRiskKernelInputSchema,
}).strict()

type ReviewToken = z.infer<typeof reviewTokenSchema>
type BoundAction = z.infer<typeof boundActionSchema>
type GuardFacts = z.infer<typeof commonGuardsSchema> & {
  readonly job_lease?: z.infer<typeof guardFactSchema>
}
type ScheduledJob = z.infer<typeof scheduledJobSchema>

const BOUND_ACTION_FIELDS = [
  'content_version',
  'content_fingerprint',
  'audience_hash',
  'channel',
  'schedule_hash',
  'sender_account_id',
  'reply_to_hash',
  'attachment_set_hash',
  'rendering_fingerprint',
  'recipient_id',
  'sequence_id',
  'scheduled_at',
] as const

function canonicalInstant(value: string): string {
  return new Date(value).toISOString()
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
}

function hashTagged(kind: string, value: unknown): string {
  return computeAgentCanonicalFingerprint({ kind, value })
}

function approvalBindingFingerprint(action: BoundAction): string {
  return hashTagged('yida-approved-action/v1', action)
}

function idempotencyKeyHash(token: ReviewToken): string {
  return hashTagged('yida-review-idempotency/v1', {
    reviewId: token.review_id,
    idempotencyKey: token.idempotency_key,
  })
}

function actionBindingsMatch(left: BoundAction, right: BoundAction): string[] {
  return BOUND_ACTION_FIELDS.filter((field) => left[field] !== right[field])
}

function tokenBindingMismatches(token: ReviewToken, action: BoundAction): string[] {
  const mismatches: string[] = []
  if (token.content_version !== action.content_version) mismatches.push('content_version')
  if (token.audience_hash !== action.audience_hash) mismatches.push('audience_hash')
  if (token.channel !== action.channel) mismatches.push('channel')
  if (token.schedule_hash !== action.schedule_hash) mismatches.push('schedule_hash')
  if (token.idempotency_key !== approvalBindingFingerprint(action)) mismatches.push('idempotency_key')
  return mismatches
}

function approvedRequest(action: BoundAction, token: ReviewToken, evidenceIds: readonly string[]): FeishuApprovalBoundRequest {
  return {
    idempotencyKeyHash: idempotencyKeyHash(token),
    requestFingerprint: hashTagged('yida-send-request/v1', action),
    approvalBindingFingerprint: approvalBindingFingerprint(action),
    approvalState: 'CURRENT_CLEAR',
    contentFingerprint: action.content_fingerprint,
    audienceFingerprint: hashTagged('yida-audience/v1', action.audience_hash),
    channel: action.channel,
    scheduleFingerprint: hashTagged('yida-schedule/v1', action.schedule_hash),
    attachmentSetFingerprint: action.attachment_set_hash,
    accountScopeId: action.sender_account_id,
    recipientScopeId: action.recipient_id,
    sequenceScopeId: action.sequence_id,
    evidenceIds: sortedUnique(evidenceIds),
  }
}

function coreEvidence(refs: readonly AgentEvidenceRef[]): AgentEvidenceRef[] {
  return [...refs]
    .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    .map((ref) => ({
      ...ref,
      capturedAt: canonicalInstant(ref.capturedAt),
      ...(ref.observedAt ? { observedAt: canonicalInstant(ref.observedAt) } : {}),
      ...(ref.expiresAt ? { expiresAt: canonicalInstant(ref.expiresAt) } : {}),
    }))
}

function scheduledJobId(tenantId: string, keyHash: string): string {
  return `yida-job:${hashTagged('yida-scheduled-job-id/v1', { tenantId, keyHash })}`
}

function makeScheduledJob(
  context: PortableExecutionContext,
  requestedJobId: string,
  token: ReviewToken,
  action: BoundAction,
  request: FeishuApprovalBoundRequest,
): ScheduledJob {
  return scheduledJobSchema.parse({
    schemaVersion: 'yida-scheduled-outreach-job/v1',
    jobId: scheduledJobId(context.tenantId, request.idempotencyKeyHash),
    requestedJobId,
    tenantId: context.tenantId,
    approvalId: token.review_id,
    approvalBindingFingerprint: request.approvalBindingFingerprint,
    idempotencyKeyHash: request.idempotencyKeyHash,
    requestFingerprint: request.requestFingerprint,
    contentFingerprint: request.contentFingerprint,
    audienceFingerprint: request.audienceFingerprint,
    channel: request.channel,
    scheduleFingerprint: request.scheduleFingerprint,
    attachmentSetFingerprint: request.attachmentSetFingerprint,
    senderAccountId: request.accountScopeId,
    recipientId: request.recipientScopeId,
    sequenceId: request.sequenceScopeId,
    scheduledAt: action.scheduled_at,
    state: 'scheduled',
    transportMode: 'fake',
  })
}

function scheduledJobMismatches(expected: ScheduledJob, actual: ScheduledJob): string[] {
  const fields = Object.keys(expected) as (keyof ScheduledJob)[]
  return fields.filter((field) => expected[field] !== actual[field]).map((field) => String(field))
}

function resultEvidence(status: string, refs: readonly AgentEvidenceRef[]): AgentEvidenceRef[] {
  if (status === 'failed' || status === 'stopped') return []
  return refs.map((ref) => structuredClone(ref))
}

function finalize(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  status: 'completed' | 'needs_review' | 'stopped' | 'failed',
  data: Record<string, unknown>,
  refs: readonly AgentEvidenceRef[],
  artifacts: readonly PreparedAgentArtifact[] = [],
  domainMutations: readonly PreparedAgentDomainMutation[] = [],
  error?: { code: string; message: string; retryable: false },
  nextHandoffs: readonly AgentSkillId[] = [],
): PreparedAgentExecution {
  const evidenceRefs = resultEvidence(status, refs)
  const prepared = {
    tenantId: context.tenantId,
    result: {
      status,
      skillId,
      data,
      evidenceRefs,
      telemetry: DETERMINISTIC_TELEMETRY,
      nextHandoffs,
      ...(error ? { error } : {}),
    },
    artifacts,
    domainMutations,
    evidenceProjections: evidenceRefs,
  }
  // The persisted portable graph must be a JSON tree. Results and artifacts
  // intentionally repeat canonical values, so break shared object references.
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify(prepared)))
}

function stopped(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  reasonCode: string,
  summary: string,
  extra: Record<string, unknown> = {},
): PreparedAgentExecution {
  return finalize(context, skillId, 'stopped', {
    reasonCode,
    summary,
    deliveryState: 'not_sent',
    ...extra,
  }, [])
}

function needsReview(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  reasonCode: string,
  summary: string,
  refs: readonly AgentEvidenceRef[],
  extra: Record<string, unknown> = {},
): PreparedAgentExecution {
  return finalize(context, skillId, 'needs_review', {
    reasonCode,
    summary,
    deliveryState: 'not_sent',
    ...extra,
  }, refs)
}

function failed(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  code: string,
  message: string,
  data: Record<string, unknown> = {},
): PreparedAgentExecution {
  const safeMessage = sanitizeAgentErrorMessage(message).slice(0, 2_000) || 'Yida portable execution failed.'
  return finalize(context, skillId, 'failed', {
    reasonCode: code,
    ...data,
  }, [], [], [], { code, message: safeMessage, retryable: false })
}

function rawData(input: AgentSkillInput): Record<string, unknown> {
  return input.data
}

function hasReviewToken(input: AgentSkillInput): boolean {
  return Object.hasOwn(rawData(input), 'review_token')
}

async function validateEvidenceDeclared(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  input: AgentSkillInput,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution | undefined> {
  for (const ref of input.evidenceRefs) {
    const declared = await ports.readEvidence(ref.id)
    if (!isDeepStrictEqual(declared, ref)) {
      return failed(context, skillId, 'evidence_integrity_failure', `Declared evidence differs: ${ref.id}`)
    }
  }
  return undefined
}

function validateApproval(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  token: ReviewToken,
  approvedAction: BoundAction,
  actualAction: BoundAction,
  refs: readonly AgentEvidenceRef[],
): PreparedAgentExecution | undefined {
  const asOf = Date.parse(context.asOf)
  if (Date.parse(token.approved_at) > asOf) {
    return stopped(context, skillId, 'approval_not_yet_valid', 'Human approval is later than the caller-supplied execution time.')
  }
  if (token.revoked_at) {
    return stopped(context, skillId, 'approval_revoked', 'Human approval was revoked; no send operation was attempted.')
  }
  if (token.expires_at && Date.parse(token.expires_at) <= asOf) {
    return stopped(context, skillId, 'approval_expired', 'Human approval expired; no send operation was attempted.')
  }
  const reviewEvidence = refs.find((ref) => ref.referenceKind === 'human_review'
    && ref.sourceType === 'human'
    && ref.sourceId === token.review_id
    && ref.confidence === 1)
  if (!reviewEvidence) {
    return stopped(context, skillId, 'approval_evidence_missing', 'Authenticated human approval evidence is missing.')
  }
  if (Date.parse(reviewEvidence.capturedAt) > asOf
    || (reviewEvidence.expiresAt && Date.parse(reviewEvidence.expiresAt) <= asOf)) {
    return stopped(context, skillId, 'approval_evidence_not_current', 'Human approval evidence is future-dated or expired.')
  }
  const tokenMismatches = tokenBindingMismatches(token, approvedAction)
  if (tokenMismatches.length > 0) {
    return stopped(context, skillId, 'approval_token_binding_mismatch', 'The authenticated approval does not bind the declared approved action.', {
      mismatchedFields: tokenMismatches,
    })
  }
  const actualMismatches = actionBindingsMatch(approvedAction, actualAction)
  if (actualMismatches.length > 0) {
    return stopped(context, skillId, 'approval_binding_mismatch', 'The actual action differs from the human-approved action.', {
      mismatchedFields: actualMismatches,
    })
  }
  return undefined
}

function validateGuards(
  context: PortableExecutionContext,
  skillId: AgentSkillId,
  guards: GuardFacts,
  refs: readonly AgentEvidenceRef[],
): PreparedAgentExecution | undefined {
  const evidenceIds = new Set(refs.map((ref) => ref.id))
  const entries = Object.entries(guards) as [string, z.infer<typeof guardFactSchema>][]
  const missingEvidence = entries.filter(([, fact]) => !evidenceIds.has(fact.evidence_id)).map(([name]) => name)
  if (missingEvidence.length > 0) {
    return needsReview(context, skillId, 'guard_evidence_missing', 'One or more execution guards lack declared evidence.', refs, {
      guardFields: missingEvidence,
    })
  }
  const blocked = entries.filter(([, fact]) => fact.state === 'CURRENT_BLOCKED').map(([name]) => name)
  if (blocked.length > 0) {
    return stopped(context, skillId, 'guard_blocked', 'A current channel safety guard blocks this action.', {
      guardFields: blocked,
    })
  }
  const unclear = entries.filter(([, fact]) => fact.state === 'UNKNOWN' || fact.state === 'STALE').map(([name]) => name)
  if (unclear.length > 0) {
    return needsReview(context, skillId, 'guard_not_current', 'A channel safety guard is unknown or stale.', refs, {
      guardFields: unclear,
    })
  }
  return undefined
}

function sendCommand(
  context: PortableExecutionContext,
  operation: FeishuLifecycleCommand['operation'],
  request: FeishuApprovalBoundRequest,
  refs: readonly AgentEvidenceRef[],
  extras: Partial<FeishuLifecycleCommand> = {},
): FeishuLifecycleCommand {
  return {
    tenantId: context.tenantId,
    asOf: canonicalInstant(context.asOf),
    operation,
    request,
    evidenceRefs: coreEvidence(refs),
    ...extras,
  }
}

async function prepareSchedule(
  context: PortableExecutionContext,
  input: AgentSkillInput,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const skillId = 'feishu/schedule-approved-outreach' as const
  if (!hasReviewToken(input)) return stopped(context, skillId, 'approval_missing', 'A human-approved review token is required before scheduling.')
  const parsed = scheduleDataSchema.safeParse(rawData(input))
  if (!parsed.success) return failed(context, skillId, 'schedule_input_invalid', parsed.error.message)
  const evidenceFailure = await validateEvidenceDeclared(context, skillId, input, ports)
  if (evidenceFailure) return evidenceFailure
  const data = parsed.data
  const approvalFailure = validateApproval(context, skillId, data.review_token, data.approved_action, data.actual_action, input.evidenceRefs)
  if (approvalFailure) return approvalFailure
  const guardFailure = validateGuards(context, skillId, data.guard_state, input.evidenceRefs)
  if (guardFailure) return guardFailure

  const request = approvedRequest(data.actual_action, data.review_token, input.evidenceRefs.map((ref) => ref.id))
  const core = reduceFeishuSendLifecycle(sendCommand(context, 'PROPOSE_JOB', request, input.evidenceRefs))
  if (core.status !== 'completed' || !core.proposal || !('snapshot' in core.proposal)) {
    return failed(context, skillId, `schedule_${core.reasonCode}`, core.error?.message ?? core.reasonCode)
  }
  const job = makeScheduledJob(context, data.job_id, data.review_token, data.actual_action, request)
  const canonicalJson = structuredClone(job) as unknown as Record<string, unknown>
  const fingerprint = computeAgentCanonicalFingerprint(canonicalJson)
  const evidenceIds = sortedUnique(input.evidenceRefs.map((ref) => ref.id))
  const artifact: PreparedAgentArtifact = {
    artifactId: `yida-scheduled-job:${request.idempotencyKeyHash}`,
    entityId: job.jobId,
    artifactType: 'scheduled_outreach_jobs',
    schemaVersion: job.schemaVersion,
    version: '1.0.0',
    fingerprint,
    canonicalJson,
    evidenceIds,
  }
  const mutation: PreparedAgentDomainMutation = {
    domainType: 'scheduled-outreach-job',
    identity: `${context.tenantId}:${request.idempotencyKeyHash}`,
    schemaVersion: job.schemaVersion,
    version: '1.0.0',
    fingerprint,
    canonicalJson,
    evidenceIds,
  }
  return finalize(context, skillId, 'completed', {
    artifactId: artifact.artifactId,
    artifactType: artifact.artifactType,
    summary: 'Human-approved outreach was deterministically scheduled once in fake mode.',
    scheduledJob: job,
    replayed: core.proposal.replayed,
  }, input.evidenceRefs, [artifact], [mutation], undefined, ['feishu/execute-channel-send'])
}

function advanceLifecycle(
  context: PortableExecutionContext,
  request: FeishuApprovalBoundRequest,
  refs: readonly AgentEvidenceRef[],
) {
  const proposed = reduceFeishuSendLifecycle(sendCommand(context, 'PROPOSE_JOB', request, refs))
  if (proposed.status !== 'completed' || !proposed.proposal || !('snapshot' in proposed.proposal)) return proposed
  const leaseFingerprint = hashTagged('yida-fake-lease/v1', {
    lifecycleId: proposed.proposal.snapshot.lifecycleId,
    asOf: canonicalInstant(context.asOf),
  })
  const claimed = reduceFeishuSendLifecycle(sendCommand(context, 'CLAIM_ATTEMPT', request, refs, {
    previous: proposed.proposal.snapshot,
    leaseFingerprint,
    eventAt: canonicalInstant(context.asOf),
  }))
  if (claimed.status !== 'completed' || !claimed.proposal || !('snapshot' in claimed.proposal)) return claimed
  const attemptId = claimed.proposal.snapshot.lastAttempt?.attemptId
  if (!attemptId) return claimed
  return reduceFeishuSendLifecycle(sendCommand(context, 'MARK_CALL_STARTED', request, refs, {
    previous: claimed.proposal.snapshot,
    attemptId,
    leaseFingerprint,
    eventAt: canonicalInstant(context.asOf),
  }))
}

async function prepareExecute(
  context: PortableExecutionContext,
  input: AgentSkillInput,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const skillId = 'feishu/execute-channel-send' as const
  if (!hasReviewToken(input)) return stopped(context, skillId, 'approval_missing', 'A human-approved review token is required before any send attempt.')
  const parsed = executeDataSchema.safeParse(rawData(input))
  if (!parsed.success) return failed(context, skillId, 'execute_input_invalid', parsed.error.message, { deliveryState: 'not_sent' })
  const evidenceFailure = await validateEvidenceDeclared(context, skillId, input, ports)
  if (evidenceFailure) return evidenceFailure
  const data = parsed.data
  const approvalFailure = validateApproval(context, skillId, data.review_token, data.approved_action, data.actual_action, input.evidenceRefs)
  if (approvalFailure) return approvalFailure
  const guardFailure = validateGuards(context, skillId, data.guard_state, input.evidenceRefs)
  if (guardFailure) return guardFailure

  const request = approvedRequest(data.actual_action, data.review_token, input.evidenceRefs.map((ref) => ref.id))
  const expectedJob = makeScheduledJob(context, data.job_id, data.review_token, data.actual_action, request)
  const jobMismatches = scheduledJobMismatches(expectedJob, data.scheduled_job)
  if (jobMismatches.length > 0) {
    return stopped(context, skillId, 'scheduled_job_binding_mismatch', 'The durable scheduled job differs from the approved action.', {
      mismatchedFields: jobMismatches,
    })
  }

  const started = advanceLifecycle(context, request, input.evidenceRefs)
  if (started.status !== 'completed' || !started.proposal || !('snapshot' in started.proposal)
    || started.proposal.snapshot.state !== 'CALL_STARTED' || !started.proposal.snapshot.lastAttempt) {
    return failed(context, skillId, `send_${started.reasonCode}`, started.error?.message ?? started.reasonCode, {
      deliveryState: 'failed',
      failureKind: 'lifecycle_failure',
    })
  }
  const attempt = started.proposal.snapshot.lastAttempt
  const acceptanceFingerprint = hashTagged('yida-fake-acceptance/v1', {
    jobId: expectedJob.jobId,
    attemptId: attempt.attemptId,
    action: data.actual_action,
    sentAt: canonicalInstant(context.asOf),
  })

  if (data.fake_outcome === 'failed') {
    const refused = reduceFeishuSendLifecycle(sendCommand(context, 'RECORD_REFUSED', request, input.evidenceRefs, {
      previous: started.proposal.snapshot,
      attemptId: attempt.attemptId,
      leaseFingerprint: attempt.leaseFingerprint,
      eventAt: canonicalInstant(context.asOf),
    }))
    return failed(context, skillId, 'fake_transport_failed', 'The deterministic fake transport reported a failed attempt.', {
      deliveryState: 'failed',
      failureKind: 'transport_failed_after_attempt',
      jobId: expectedJob.jobId,
      approvalId: data.review_token.review_id,
      attemptCount: refused.proposal && 'snapshot' in refused.proposal ? refused.proposal.snapshot.attemptCount : 1,
      transportMode: 'fake',
    })
  }

  const accepted = reduceFeishuSendLifecycle(sendCommand(context, 'RECORD_ACCEPTED', request, input.evidenceRefs, {
    previous: started.proposal.snapshot,
    attemptId: attempt.attemptId,
    leaseFingerprint: attempt.leaseFingerprint,
    acceptanceFingerprint,
    eventAt: canonicalInstant(context.asOf),
  }))
  if (accepted.status !== 'completed' || !accepted.proposal || !('snapshot' in accepted.proposal)) {
    return failed(context, skillId, `send_${accepted.reasonCode}`, accepted.error?.message ?? accepted.reasonCode, {
      deliveryState: 'failed',
      failureKind: 'acceptance_record_failure',
    })
  }
  const receipt = {
    schemaVersion: 'yida-fake-send-receipt/v1',
    receiptId: `yida-fake-receipt:${acceptanceFingerprint}`,
    tenantId: context.tenantId,
    jobId: expectedJob.jobId,
    approvalId: data.review_token.review_id,
    transportMode: 'fake',
    deliveryState: 'accepted',
    providerAcceptanceId: `fake-acceptance:${acceptanceFingerprint}`,
    contentVersion: data.actual_action.content_version,
    contentFingerprint: data.actual_action.content_fingerprint,
    audienceHash: data.actual_action.audience_hash,
    recipientId: data.actual_action.recipient_id,
    channel: data.actual_action.channel,
    senderAccountId: data.actual_action.sender_account_id,
    scheduledAt: data.actual_action.scheduled_at,
    sentAt: canonicalInstant(context.asOf),
    attemptCount: accepted.proposal.snapshot.attemptCount,
  }
  const canonicalJson = receipt as unknown as Record<string, unknown>
  const fingerprint = computeAgentCanonicalFingerprint(canonicalJson)
  const evidenceIds = sortedUnique(input.evidenceRefs.map((ref) => ref.id))
  const artifact: PreparedAgentArtifact = {
    artifactId: receipt.receiptId,
    entityId: expectedJob.jobId,
    artifactType: 'provider_send_acceptance',
    schemaVersion: receipt.schemaVersion,
    version: '1.0.0',
    fingerprint,
    canonicalJson,
    evidenceIds,
  }
  return finalize(context, skillId, 'completed', {
    artifactId: artifact.artifactId,
    artifactType: artifact.artifactType,
    summary: 'Deterministic fake transport accepted the human-approved action; no network call occurred.',
    sendResult: receipt,
  }, input.evidenceRefs, [artifact], [], undefined, ['feishu/monitor-channel-risk', 'fupan/classify-outcome'])
}

async function prepareMonitor(
  context: PortableExecutionContext,
  input: AgentSkillInput,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const skillId = 'feishu/monitor-channel-risk' as const
  const parsed = monitorDataSchema.safeParse(rawData(input))
  if (!parsed.success) return failed(context, skillId, 'monitor_input_invalid', parsed.error.message)
  const evidenceFailure = await validateEvidenceDeclared(context, skillId, input, ports)
  if (evidenceFailure) return evidenceFailure
  const riskInput = parsed.data.risk_input
  if (riskInput.tenantId !== context.tenantId || !isDeepStrictEqual(riskInput.evidenceRefs, coreEvidence(input.evidenceRefs))) {
    return failed(context, skillId, 'monitor_evidence_binding_mismatch', 'Risk input tenant or evidence differs from the portable envelope.')
  }
  const core = reduceFeishuRisk(riskInput)
  if (core.status === 'failed') return failed(context, skillId, `monitor_${core.reasonCode}`, core.error?.message ?? core.reasonCode)
  const data = {
    artifactType: 'channel_risk_state',
    summary: 'Channel risk was observed and reported without applying any state transition.',
    reasonCode: core.reasonCode,
    riskSignal: core.proposal ?? null,
    notAuthorization: true,
    stateMutationApplied: false,
  }
  if (core.status === 'stopped') {
    return finalize(context, skillId, 'stopped', data, [], [], [])
  }
  const canonicalJson = data as unknown as Record<string, unknown>
  const fingerprint = computeAgentCanonicalFingerprint(canonicalJson)
  const evidenceIds = sortedUnique(input.evidenceRefs.map((ref) => ref.id))
  const artifact: PreparedAgentArtifact = {
    artifactId: `yida-channel-risk:${fingerprint}`,
    entityId: riskInput.scope.sequenceScopeId,
    artifactType: 'channel_risk_state',
    schemaVersion: 'yida-channel-risk-state/v1',
    version: '1.0.0',
    fingerprint,
    canonicalJson,
    evidenceIds,
  }
  return finalize(context, skillId, core.status, {
    artifactId: artifact.artifactId,
    ...data,
  }, input.evidenceRefs, [artifact], [], undefined, ['fupan/classify-outcome'])
}

function invocationSkill(invocation: PortableModuleInvocation | undefined): (typeof YIDA_PORTABLE_SKILL_IDS)[number] | undefined {
  if (invocation?.agentId !== 'feishu') return undefined
  return YIDA_PORTABLE_SKILL_IDS.find((skillId) => skillId === invocation.skillId)
}

/**
 * Static, fake-only Yida/Feishu portable module. It has no provider, credential,
 * HTTP, worker, or production registration port. The manifest-selected Skill is
 * the only dispatch authority; input data cannot select a send operation.
 */
export function createYidaPortableModule(): PortableAgentModule {
  return {
    agentId: 'feishu',
    moduleVersion: YIDA_PORTABLE_MODULE_VERSION,
    skillIds: YIDA_PORTABLE_SKILL_IDS,
    async prepare(context, input, ports, invocation): Promise<PreparedAgentExecution> {
      const skillId = invocationSkill(invocation)
      if (!skillId) {
        return failed(context, 'feishu/schedule-approved-outreach', 'invocation_skill_invalid', 'Manifest-selected Feishu Skill is required.')
      }
      if (skillId === 'feishu/schedule-approved-outreach') return prepareSchedule(context, input, ports)
      if (skillId === 'feishu/execute-channel-send') return prepareExecute(context, input, ports)
      return prepareMonitor(context, input, ports)
    },
  }
}

export const yidaPortableModule = createYidaPortableModule()
