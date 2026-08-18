import { z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentSha256Schema,
  sanitizeAgentErrorMessage,
} from './agent-runtime.js'

export const FEISHU_SEND_LIFECYCLE_SCHEMA_VERSION = 'feishu-send-lifecycle/v1' as const
export const FEISHU_CHANNEL_EVENT_SCHEMA_VERSION = 'feishu-channel-event/v1' as const
export const FEISHU_SEND_TRANSITION_PROPOSAL_SCHEMA_VERSION = 'feishu-send-transition-proposal/v1' as const
export const FEISHU_RISK_TRANSITION_PROPOSAL_SCHEMA_VERSION = 'feishu-risk-transition-proposal/v1' as const

const idSchema = z.string().trim().min(1).max(256)
const feishuCanonicalInstantSchema = z.string()
  .datetime({ offset: true })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'must be canonical UTC milliseconds')

const feishuEvidenceRefSchema = agentEvidenceRefSchema.extend({
  capturedAt: feishuCanonicalInstantSchema,
  observedAt: feishuCanonicalInstantSchema.optional(),
  expiresAt: feishuCanonicalInstantSchema.optional(),
}).strict().superRefine((ref, context) => {
  if (ref.expiresAt && (Date.parse(ref.expiresAt) < Date.parse(ref.capturedAt)
    || (ref.observedAt && Date.parse(ref.expiresAt) < Date.parse(ref.observedAt)))) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt cannot precede observedAt or capturedAt' })
  }
})

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUniqueIds(min = 0, max = 1_000) {
  return z.array(idSchema).min(min).max(max).superRefine((ids, context) => {
    const expected = [...new Set(ids)].sort(compareUtf16)
    if (expected.length !== ids.length || expected.some((id, index) => id !== ids[index])) {
      context.addIssue({ code: 'custom', message: 'IDs must be unique and sorted by UTF-16 code units' })
    }
  })
}

export const feishuFactStateSchema = z.enum(['CURRENT_CLEAR', 'CURRENT_BLOCKED', 'UNKNOWN', 'STALE'])
export type FeishuFactState = z.infer<typeof feishuFactStateSchema>

export const feishuChannelSchema = z.enum(['email', 'linkedin', 'whatsapp'])
export type FeishuChannel = z.infer<typeof feishuChannelSchema>

export const feishuExactRiskScopeSchema = z.object({
  accountScopeId: idSchema,
  recipientScopeId: idSchema,
  sequenceScopeId: idSchema,
}).strict()
export type FeishuExactRiskScope = z.infer<typeof feishuExactRiskScopeSchema>

export const feishuApprovalBoundRequestSchema = z.object({
  idempotencyKeyHash: agentSha256Schema,
  requestFingerprint: agentSha256Schema,
  approvalBindingFingerprint: agentSha256Schema,
  approvalState: feishuFactStateSchema,
  contentFingerprint: agentSha256Schema,
  audienceFingerprint: agentSha256Schema,
  channel: feishuChannelSchema,
  scheduleFingerprint: agentSha256Schema,
  attachmentSetFingerprint: agentSha256Schema,
  accountScopeId: idSchema,
  recipientScopeId: idSchema,
  sequenceScopeId: idSchema,
  evidenceIds: sortedUniqueIds(1, 100),
}).strict()
export type FeishuApprovalBoundRequest = z.infer<typeof feishuApprovalBoundRequestSchema>

export const feishuAttemptStateSchema = z.enum([
  'CLAIMED',
  'CALL_STARTED',
  'ACCEPTED',
  'REFUSED',
  'RECONCILIATION_REQUIRED',
])

export const feishuSendAttemptSnapshotSchema = z.object({
  attemptId: idSchema,
  attemptNumber: z.number().int().positive(),
  leaseFingerprint: agentSha256Schema,
  state: feishuAttemptStateSchema,
  claimedAt: feishuCanonicalInstantSchema,
  callStartedAt: feishuCanonicalInstantSchema.optional(),
  acceptanceFingerprint: agentSha256Schema.optional(),
  terminalAt: feishuCanonicalInstantSchema.optional(),
}).strict().superRefine((attempt, context) => {
  if (attempt.state === 'CALL_STARTED' && !attempt.callStartedAt) {
    context.addIssue({ code: 'custom', path: ['callStartedAt'], message: 'call-started attempt requires callStartedAt' })
  }
  if (attempt.state === 'ACCEPTED' && (!attempt.callStartedAt || !attempt.acceptanceFingerprint || !attempt.terminalAt)) {
    context.addIssue({ code: 'custom', message: 'accepted attempt requires call, acceptance, and terminal bindings' })
  }
  if ((attempt.state === 'REFUSED' || attempt.state === 'RECONCILIATION_REQUIRED') && !attempt.terminalAt) {
    context.addIssue({ code: 'custom', path: ['terminalAt'], message: 'terminal attempt state requires terminalAt' })
  }
})
export type FeishuSendAttemptSnapshot = z.infer<typeof feishuSendAttemptSnapshotSchema>

export const feishuLifecycleStateSchema = z.enum([
  'PROPOSED',
  'CLAIMED',
  'CALL_STARTED',
  'ACCEPTED',
  'RECONCILIATION_REQUIRED',
  'STOPPED',
])

export const feishuLifecycleSnapshotSchema = z.object({
  schemaVersion: z.literal(FEISHU_SEND_LIFECYCLE_SCHEMA_VERSION),
  lifecycleId: idSchema,
  fingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  idempotencyKeyHash: agentSha256Schema,
  requestFingerprint: agentSha256Schema,
  approvalBindingFingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  audienceFingerprint: agentSha256Schema,
  channel: feishuChannelSchema,
  scheduleFingerprint: agentSha256Schema,
  attachmentSetFingerprint: agentSha256Schema,
  scope: feishuExactRiskScopeSchema,
  state: feishuLifecycleStateSchema,
  attemptCount: z.number().int().nonnegative(),
  lastAttempt: feishuSendAttemptSnapshotSchema.optional(),
  evidenceIds: sortedUniqueIds(1, 100),
  updatedAt: feishuCanonicalInstantSchema,
  notAuthorization: z.literal(true),
}).strict().superRefine((snapshot, context) => {
  if (snapshot.lastAttempt && snapshot.lastAttempt.attemptNumber !== snapshot.attemptCount) {
    context.addIssue({ code: 'custom', path: ['attemptCount'], message: 'attemptCount must equal last attempt number' })
  }
  if (!snapshot.lastAttempt && snapshot.attemptCount !== 0) {
    context.addIssue({ code: 'custom', path: ['attemptCount'], message: 'attemptCount requires a last attempt' })
  }
  const expectedAttemptState = snapshot.state === 'CLAIMED'
    ? 'CLAIMED'
    : snapshot.state === 'CALL_STARTED'
      ? 'CALL_STARTED'
      : snapshot.state === 'ACCEPTED'
        ? 'ACCEPTED'
        : snapshot.state === 'RECONCILIATION_REQUIRED'
          ? 'RECONCILIATION_REQUIRED'
          : undefined
  if (expectedAttemptState && snapshot.lastAttempt?.state !== expectedAttemptState) {
    context.addIssue({ code: 'custom', path: ['lastAttempt', 'state'], message: 'lifecycle and attempt state mismatch' })
  }
})
export type FeishuLifecycleSnapshot = z.infer<typeof feishuLifecycleSnapshotSchema>

export const feishuLifecycleOperationSchema = z.enum([
  'PROPOSE_JOB',
  'CLAIM_ATTEMPT',
  'MARK_CALL_STARTED',
  'RECORD_ACCEPTED',
  'RECORD_REFUSED',
  'RECORD_UNCERTAIN',
  'LEASE_LOST_AFTER_CALL',
  'QUEUE_REDELIVERY',
])

export const feishuLifecycleCommandSchema = z.object({
  tenantId: z.string().uuid(),
  asOf: feishuCanonicalInstantSchema,
  operation: feishuLifecycleOperationSchema,
  request: feishuApprovalBoundRequestSchema,
  previous: feishuLifecycleSnapshotSchema.optional(),
  attemptId: idSchema.optional(),
  leaseFingerprint: agentSha256Schema.optional(),
  acceptanceFingerprint: agentSha256Schema.optional(),
  eventAt: feishuCanonicalInstantSchema.optional(),
  evidenceRefs: z.array(feishuEvidenceRefSchema).max(100),
}).strict().superRefine((command, context) => {
  if (command.operation !== 'PROPOSE_JOB' && !command.previous) {
    context.addIssue({ code: 'custom', path: ['previous'], message: 'operation requires a previous lifecycle snapshot' })
  }
  if (command.operation === 'CLAIM_ATTEMPT' && (!command.leaseFingerprint || !command.eventAt)) {
    context.addIssue({ code: 'custom', message: 'claim requires leaseFingerprint and eventAt' })
  }
  if (['MARK_CALL_STARTED', 'RECORD_REFUSED', 'RECORD_UNCERTAIN', 'LEASE_LOST_AFTER_CALL'].includes(command.operation)
    && (!command.attemptId || !command.leaseFingerprint || !command.eventAt)) {
    context.addIssue({ code: 'custom', message: 'attempt transition requires attemptId, leaseFingerprint, and eventAt' })
  }
  if (command.operation === 'RECORD_ACCEPTED'
    && (!command.attemptId || !command.leaseFingerprint || !command.acceptanceFingerprint || !command.eventAt)) {
    context.addIssue({ code: 'custom', message: 'acceptance requires attempt, lease, acceptance, and event time' })
  }
})
export type FeishuLifecycleCommand = z.infer<typeof feishuLifecycleCommandSchema>

export const feishuNormalizedChannelEventTypeSchema = z.enum([
  'QUALIFIED_REPLY',
  'UNSUBSCRIBE',
  'COMPLAINT',
  'HARD_BOUNCE',
  'SOFT_BOUNCE',
  'DELIVERED',
  'OPENED',
  'CLICKED',
  'CHALLENGE',
  'ACCOUNT_BLOCK',
  'NO_MATERIAL_EVENT',
])

export const feishuNormalizedChannelEventSchema = z.object({
  schemaVersion: z.literal(FEISHU_CHANNEL_EVENT_SCHEMA_VERSION),
  eventId: idSchema,
  eventFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  accountScopeId: idSchema,
  recipientScopeId: idSchema,
  sequenceScopeId: idSchema,
  jobId: idSchema.optional(),
  attemptId: idSchema.optional(),
  eventType: feishuNormalizedChannelEventTypeSchema,
  identityState: feishuFactStateSchema,
  observedAt: feishuCanonicalInstantSchema,
  capturedAt: feishuCanonicalInstantSchema,
  expiresAt: feishuCanonicalInstantSchema.optional(),
  evidenceIds: sortedUniqueIds(1, 100),
}).strict().superRefine((event, context) => {
  if (Date.parse(event.observedAt) > Date.parse(event.capturedAt)) {
    context.addIssue({ code: 'custom', path: ['observedAt'], message: 'observedAt cannot follow capturedAt' })
  }
  if (event.expiresAt && (Date.parse(event.expiresAt) < Date.parse(event.capturedAt)
    || Date.parse(event.expiresAt) < Date.parse(event.observedAt))) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt cannot precede observedAt or capturedAt' })
  }
})
export type FeishuNormalizedChannelEvent = z.infer<typeof feishuNormalizedChannelEventSchema>

export const feishuRiskKernelInputSchema = z.object({
  tenantId: z.string().uuid(),
  asOf: feishuCanonicalInstantSchema,
  previousState: feishuFactStateSchema,
  scope: feishuExactRiskScopeSchema,
  suppressionState: feishuFactStateSchema,
  replyStopState: feishuFactStateSchema,
  accountHealthState: feishuFactStateSchema,
  factEvidenceIds: z.object({
    suppression: sortedUniqueIds(0, 100),
    replyStop: sortedUniqueIds(0, 100),
    accountHealth: sortedUniqueIds(0, 100),
  }).strict(),
  events: z.array(feishuNormalizedChannelEventSchema).max(10_000),
  evidenceRefs: z.array(feishuEvidenceRefSchema).max(10_000),
}).strict().superRefine((input, context) => {
  const facts = [
    ['suppressionState', input.suppressionState, input.factEvidenceIds.suppression],
    ['replyStopState', input.replyStopState, input.factEvidenceIds.replyStop],
    ['accountHealthState', input.accountHealthState, input.factEvidenceIds.accountHealth],
  ] as const
  for (const [field, state, evidenceIds] of facts) {
    if (state !== 'UNKNOWN' && evidenceIds.length === 0) {
      context.addIssue({ code: 'custom', path: [field], message: 'asserted risk fact requires evidence' })
    }
  }
})
export type FeishuRiskKernelInput = z.infer<typeof feishuRiskKernelInputSchema>

export const feishuSendTransitionProposalSchema = z.object({
  schemaVersion: z.literal(FEISHU_SEND_TRANSITION_PROPOSAL_SCHEMA_VERSION),
  proposalId: idSchema,
  fingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  operation: feishuLifecycleOperationSchema,
  previousSnapshotFingerprint: agentSha256Schema.optional(),
  snapshot: feishuLifecycleSnapshotSchema,
  replayed: z.boolean(),
  reasonCodes: sortedUniqueIds(1, 20),
  evidenceIds: sortedUniqueIds(1, 100),
  notAuthorization: z.literal(true),
}).strict()
export type FeishuSendTransitionProposal = z.infer<typeof feishuSendTransitionProposalSchema>

export const feishuRiskTransitionProposalSchema = z.object({
  schemaVersion: z.literal(FEISHU_RISK_TRANSITION_PROPOSAL_SCHEMA_VERSION),
  proposalId: idSchema,
  fingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  previousState: feishuFactStateSchema,
  proposedState: feishuFactStateSchema,
  reasonCodes: sortedUniqueIds(1, 20),
  scope: feishuExactRiskScopeSchema,
  eventIds: sortedUniqueIds(0, 10_000),
  evidenceIds: sortedUniqueIds(0, 10_000),
  notAuthorization: z.literal(true),
}).strict()
export type FeishuRiskTransitionProposal = z.infer<typeof feishuRiskTransitionProposalSchema>

export const feishuKernelProposalSchema = z.union([
  feishuSendTransitionProposalSchema,
  feishuRiskTransitionProposalSchema,
])
export type FeishuKernelProposal = z.infer<typeof feishuKernelProposalSchema>

export const feishuLifecycleKernelResultSchema = z.object({
  status: z.enum(['completed', 'needs_review', 'stopped', 'failed']),
  reasonCode: idSchema,
  notAuthorization: z.literal(true),
  proposal: feishuKernelProposalSchema.optional(),
  artifacts: z.array(feishuKernelProposalSchema).max(1),
  domainMutations: z.array(z.never()).max(0),
  error: z.object({
    code: idSchema,
    message: z.string().trim().min(1).max(2_000).refine(
      (message) => message === sanitizeAgentErrorMessage(message),
      { message: 'error message must already be sanitized' },
    ),
    retryable: z.literal(false),
  }).strict().optional(),
}).strict().superRefine((result, context) => {
  if ((result.status === 'stopped' || result.status === 'failed') && result.artifacts.length > 0) {
    context.addIssue({ code: 'custom', path: ['artifacts'], message: 'stopped/failed result cannot emit artifacts' })
  }
  if (result.status === 'failed' && result.proposal) {
    context.addIssue({ code: 'custom', path: ['proposal'], message: 'failed result cannot emit a proposal' })
  }
  if (result.status === 'failed' && !result.error) {
    context.addIssue({ code: 'custom', path: ['error'], message: 'failed result requires a sanitized error' })
  }
})
export type FeishuLifecycleKernelResult = z.infer<typeof feishuLifecycleKernelResultSchema>
