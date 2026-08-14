import {
  computeAgentCanonicalFingerprint,
  feishuLifecycleCommandSchema,
  feishuLifecycleKernelResultSchema,
  feishuRiskKernelInputSchema,
  sanitizeAgentErrorMessage,
  type AgentEvidenceRef,
  type FeishuApprovalBoundRequest,
  type FeishuExactRiskScope,
  type FeishuFactState,
  type FeishuKernelProposal,
  type FeishuLifecycleCommand,
  type FeishuLifecycleKernelResult,
  type FeishuLifecycleSnapshot,
  type FeishuNormalizedChannelEvent,
  type FeishuRiskKernelInput,
  type FeishuRiskTransitionProposal,
  type FeishuSendAttemptSnapshot,
  type FeishuSendTransitionProposal,
} from '@aivoya/contracts'

const HARD_STOP_EVENTS = new Set<FeishuNormalizedChannelEvent['eventType']>([
  'QUALIFIED_REPLY',
  'UNSUBSCRIBE',
  'COMPLAINT',
  'HARD_BOUNCE',
])

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function withoutFingerprint<T extends { fingerprint: string }>(value: T): Omit<T, 'fingerprint'> {
  const { fingerprint: _ignored, ...content } = value
  void _ignored
  return content
}

function snapshotFingerprint(snapshot: Omit<FeishuLifecycleSnapshot, 'fingerprint'>): string {
  return computeAgentCanonicalFingerprint(snapshot)
}

function sealSnapshot(snapshot: Omit<FeishuLifecycleSnapshot, 'fingerprint'>): FeishuLifecycleSnapshot {
  return { ...snapshot, fingerprint: snapshotFingerprint(snapshot) }
}

function sealSendProposal(
  content: Omit<FeishuSendTransitionProposal, 'proposalId' | 'fingerprint'>,
): FeishuSendTransitionProposal {
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...content,
    proposalId: `feishu-send-transition:${fingerprint}`,
    fingerprint,
  }
}

function sealRiskProposal(
  content: Omit<FeishuRiskTransitionProposal, 'proposalId' | 'fingerprint'>,
): FeishuRiskTransitionProposal {
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...content,
    proposalId: `feishu-risk-transition:${fingerprint}`,
    fingerprint,
  }
}

function completed(proposal: FeishuKernelProposal, reasonCode: string): FeishuLifecycleKernelResult {
  return feishuLifecycleKernelResultSchema.parse({
    status: 'completed', reasonCode, notAuthorization: true,
    proposal, artifacts: [proposal], domainMutations: [],
  })
}

function review(proposal: FeishuKernelProposal, reasonCode: string): FeishuLifecycleKernelResult {
  return feishuLifecycleKernelResultSchema.parse({
    status: 'needs_review', reasonCode, notAuthorization: true,
    proposal, artifacts: [proposal], domainMutations: [],
  })
}

function stopped(proposal: FeishuKernelProposal | undefined, reasonCode: string): FeishuLifecycleKernelResult {
  return feishuLifecycleKernelResultSchema.parse({
    status: 'stopped', reasonCode, notAuthorization: true,
    ...(proposal ? { proposal } : {}), artifacts: [], domainMutations: [],
  })
}

function failed(reasonCode: string, error: unknown): FeishuLifecycleKernelResult {
  return feishuLifecycleKernelResultSchema.parse({
    status: 'failed', reasonCode, notAuthorization: true,
    artifacts: [], domainMutations: [],
    error: { code: reasonCode, message: sanitizeFeishuKernelFailure(error), retryable: false },
  })
}

export function sanitizeFeishuKernelFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return sanitizeAgentErrorMessage(message)
    .slice(0, 2_000) || 'Feishu kernel rejected invalid input.'
}

function milliseconds(value: string): number {
  return Date.parse(value)
}

function exactEvidenceClosure(
  tenantId: string,
  asOf: string,
  requiredIds: readonly string[],
  refs: readonly AgentEvidenceRef[],
): { state: 'CURRENT' | 'STALE'; refs: AgentEvidenceRef[] } {
  const sortedRefs = [...refs].sort((left, right) => compareUtf16(left.id, right.id))
  const refIds = sortedRefs.map(({ id }) => id)
  const expected = sortedUnique(requiredIds)
  if (refIds.length !== expected.length || refIds.some((id, index) => id !== expected[index])) {
    throw new Error('evidence closure does not exactly match declared IDs')
  }
  const asOfMs = milliseconds(asOf)
  let stale = false
  for (const ref of sortedRefs) {
    if (ref.tenantId !== tenantId) throw new Error('cross-tenant evidence')
    const capturedAt = milliseconds(ref.capturedAt)
    const observedAt = ref.observedAt ? milliseconds(ref.observedAt) : capturedAt
    if (capturedAt > asOfMs || observedAt > asOfMs) throw new Error('future evidence relative to caller asOf')
    if (ref.expiresAt && milliseconds(ref.expiresAt) <= asOfMs) stale = true
  }
  return { state: stale ? 'STALE' : 'CURRENT', refs: sortedRefs }
}

function requestScope(request: FeishuApprovalBoundRequest): FeishuExactRiskScope {
  return {
    accountScopeId: request.accountScopeId,
    recipientScopeId: request.recipientScopeId,
    sequenceScopeId: request.sequenceScopeId,
  }
}

function lifecycleId(tenantId: string, request: FeishuApprovalBoundRequest): string {
  return `feishu-lifecycle:${computeAgentCanonicalFingerprint({
    tenantId,
    idempotencyKeyHash: request.idempotencyKeyHash,
    requestFingerprint: request.requestFingerprint,
    approvalBindingFingerprint: request.approvalBindingFingerprint,
    contentFingerprint: request.contentFingerprint,
    audienceFingerprint: request.audienceFingerprint,
    channel: request.channel,
    scheduleFingerprint: request.scheduleFingerprint,
    attachmentSetFingerprint: request.attachmentSetFingerprint,
    scope: requestScope(request),
    evidenceIds: request.evidenceIds,
  })}`
}

function requestBindingsMatch(snapshot: FeishuLifecycleSnapshot, request: FeishuApprovalBoundRequest): boolean {
  return snapshot.idempotencyKeyHash === request.idempotencyKeyHash
    && snapshot.requestFingerprint === request.requestFingerprint
    && snapshot.approvalBindingFingerprint === request.approvalBindingFingerprint
    && snapshot.contentFingerprint === request.contentFingerprint
    && snapshot.audienceFingerprint === request.audienceFingerprint
    && snapshot.channel === request.channel
    && snapshot.scheduleFingerprint === request.scheduleFingerprint
    && snapshot.attachmentSetFingerprint === request.attachmentSetFingerprint
    && snapshot.scope.accountScopeId === request.accountScopeId
    && snapshot.scope.recipientScopeId === request.recipientScopeId
    && snapshot.scope.sequenceScopeId === request.sequenceScopeId
    && JSON.stringify(snapshot.evidenceIds) === JSON.stringify(request.evidenceIds)
}

function assertSnapshotIntegrity(snapshot: FeishuLifecycleSnapshot): void {
  if (snapshot.fingerprint !== snapshotFingerprint(withoutFingerprint(snapshot))) {
    throw new Error('previous lifecycle snapshot fingerprint mismatch')
  }
}

function transitionProposal(
  command: FeishuLifecycleCommand,
  snapshot: FeishuLifecycleSnapshot,
  replayed: boolean,
  reasonCode: string,
): FeishuSendTransitionProposal {
  return sealSendProposal({
    schemaVersion: 'feishu-send-transition-proposal/v1',
    tenantId: command.tenantId,
    operation: command.operation,
    ...(command.previous ? { previousSnapshotFingerprint: command.previous.fingerprint } : {}),
    snapshot,
    replayed,
    reasonCodes: [reasonCode],
    evidenceIds: [...command.request.evidenceIds],
    notAuthorization: true,
  })
}

function riskForRequest(
  command: FeishuLifecycleCommand,
  proposedState: FeishuFactState,
  reasonCode: string,
): FeishuRiskTransitionProposal {
  return sealRiskProposal({
    schemaVersion: 'feishu-risk-transition-proposal/v1', tenantId: command.tenantId,
    previousState: 'UNKNOWN', proposedState, reasonCodes: [reasonCode], scope: requestScope(command.request),
    eventIds: [], evidenceIds: [...command.request.evidenceIds], notAuthorization: true,
  })
}

function validateLifecycleAuthority(command: FeishuLifecycleCommand): FeishuLifecycleKernelResult | undefined {
  const evidence = exactEvidenceClosure(command.tenantId, command.asOf, command.request.evidenceIds, command.evidenceRefs)
  if (evidence.state === 'STALE' || command.request.approvalState === 'STALE') {
    const proposal = riskForRequest(command, 'STALE', 'approval_stale')
    return review(proposal, 'approval_stale')
  }
  if (command.request.approvalState === 'UNKNOWN') {
    const proposal = riskForRequest(command, 'UNKNOWN', 'approval_unknown')
    return review(proposal, 'approval_unknown')
  }
  if (command.request.approvalState === 'CURRENT_BLOCKED') {
    const proposal = riskForRequest(command, 'CURRENT_BLOCKED', 'approval_blocked')
    return stopped(proposal, 'approval_blocked')
  }
  return undefined
}

function assertPreviousBinding(command: FeishuLifecycleCommand): FeishuLifecycleKernelResult | undefined {
  const previous = command.previous
  if (!previous) return undefined
  assertSnapshotIntegrity(previous)
  if (previous.tenantId !== command.tenantId) return failed('tenant_conflict', new Error('cross-tenant lifecycle snapshot'))
  if (previous.idempotencyKeyHash !== command.request.idempotencyKeyHash) {
    return failed('idempotency_scope_conflict', new Error('previous lifecycle key hash differs'))
  }
  if (previous.requestFingerprint !== command.request.requestFingerprint) {
    return failed('idempotency_conflict', new Error('same key hash has changed request fingerprint'))
  }
  if (!requestBindingsMatch(previous, command.request)) {
    return failed('binding_conflict', new Error('request binding differs from previous lifecycle snapshot'))
  }
  if (previous.lifecycleId !== lifecycleId(command.tenantId, command.request)) {
    return failed('lifecycle_identity_conflict', new Error('lifecycle identity is not authoritative for immutable request bindings'))
  }
  return undefined
}

function eventTime(command: FeishuLifecycleCommand): string {
  const value = command.eventAt ?? command.asOf
  if (milliseconds(value) > milliseconds(command.asOf)) throw new Error('eventAt is after caller asOf')
  if (command.previous && milliseconds(value) < milliseconds(command.previous.updatedAt)) throw new Error('eventAt precedes previous lifecycle state')
  return value
}

function assertAttemptBinding(command: FeishuLifecycleCommand, requiredState: 'CLAIMED' | 'CALL_STARTED'): FeishuSendAttemptSnapshot {
  const attempt = command.previous?.lastAttempt
  if (!attempt || attempt.state !== requiredState) throw new Error(`operation requires ${requiredState} attempt`)
  if (attempt.attemptId !== command.attemptId || attempt.leaseFingerprint !== command.leaseFingerprint) {
    throw new Error('attempt or lease binding mismatch')
  }
  return attempt
}

function withAttempt(
  previous: FeishuLifecycleSnapshot,
  state: FeishuLifecycleSnapshot['state'],
  attempt: FeishuSendAttemptSnapshot,
  updatedAt: string,
): FeishuLifecycleSnapshot {
  return sealSnapshot({
    ...withoutFingerprint(previous),
    state,
    attemptCount: attempt.attemptNumber,
    lastAttempt: attempt,
    updatedAt,
  })
}

export function reduceFeishuSendLifecycle(input: unknown): FeishuLifecycleKernelResult {
  const parsed = feishuLifecycleCommandSchema.safeParse(input)
  if (!parsed.success) return failed('input_invalid', parsed.error)
  const command = parsed.data
  try {
    const bindingFailure = assertPreviousBinding(command)
    if (bindingFailure) return bindingFailure
    const authority = validateLifecycleAuthority(command)
    if (authority) return authority

    if (command.operation === 'PROPOSE_JOB') {
      if (command.previous) {
        const proposal = transitionProposal(command, command.previous, true, 'exact_replay')
        return completed(proposal, 'exact_replay')
      }
      const content = {
        schemaVersion: 'feishu-send-lifecycle/v1' as const,
        lifecycleId: lifecycleId(command.tenantId, command.request),
        tenantId: command.tenantId,
        idempotencyKeyHash: command.request.idempotencyKeyHash,
        requestFingerprint: command.request.requestFingerprint,
        approvalBindingFingerprint: command.request.approvalBindingFingerprint,
        contentFingerprint: command.request.contentFingerprint,
        audienceFingerprint: command.request.audienceFingerprint,
        channel: command.request.channel,
        scheduleFingerprint: command.request.scheduleFingerprint,
        attachmentSetFingerprint: command.request.attachmentSetFingerprint,
        scope: requestScope(command.request),
        state: 'PROPOSED' as const,
        attemptCount: 0,
        evidenceIds: [...command.request.evidenceIds],
        updatedAt: command.asOf,
        notAuthorization: true as const,
      }
      const snapshot = sealSnapshot(content)
      return completed(transitionProposal(command, snapshot, false, 'job_proposed'), 'job_proposed')
    }

    const previous = command.previous!
    if (previous.state === 'ACCEPTED' && command.operation === 'RECORD_ACCEPTED') {
      const attempt = previous.lastAttempt
      if (!attempt
        || attempt.attemptId !== command.attemptId
        || attempt.leaseFingerprint !== command.leaseFingerprint) {
        return failed('acceptance_conflict', new Error('terminal acceptance attempt or lease changed'))
      }
      if (attempt.acceptanceFingerprint !== command.acceptanceFingerprint) {
        return failed('acceptance_conflict', new Error('terminal acceptance fingerprint changed'))
      }
      return completed(transitionProposal(command, previous, true, 'acceptance_exact_replay'), 'acceptance_exact_replay')
    }
    if (previous.state === 'ACCEPTED' && command.operation === 'QUEUE_REDELIVERY') {
      return completed(transitionProposal(command, previous, true, 'accepted_terminal_replay'), 'accepted_terminal_replay')
    }
    if (previous.state === 'ACCEPTED') return stopped(undefined, 'accepted_is_terminal')
    if (previous.state === 'RECONCILIATION_REQUIRED' && command.operation === 'QUEUE_REDELIVERY') {
      return review(transitionProposal(command, previous, true, 'reconciliation_pending'), 'reconciliation_pending')
    }
    if (previous.state === 'RECONCILIATION_REQUIRED') return stopped(undefined, 'reconciliation_pending')
    if (previous.state === 'STOPPED') return stopped(undefined, 'lifecycle_stopped')
    if (command.operation === 'QUEUE_REDELIVERY') {
      return completed(transitionProposal(command, previous, true, 'queue_redelivery_replay'), 'queue_redelivery_replay')
    }

    if (command.operation === 'CLAIM_ATTEMPT') {
      if (previous.state === 'CLAIMED' || previous.state === 'CALL_STARTED') return stopped(undefined, 'active_attempt_exists')
      const at = eventTime(command)
      const number = previous.attemptCount + 1
      const attempt: FeishuSendAttemptSnapshot = {
        attemptId: `feishu-attempt:${computeAgentCanonicalFingerprint({ lifecycleId: previous.lifecycleId, number, leaseFingerprint: command.leaseFingerprint })}`,
        attemptNumber: number,
        leaseFingerprint: command.leaseFingerprint!,
        state: 'CLAIMED',
        claimedAt: at,
      }
      const snapshot = withAttempt(previous, 'CLAIMED', attempt, at)
      return completed(transitionProposal(command, snapshot, false, 'attempt_claimed'), 'attempt_claimed')
    }

    if (command.operation === 'MARK_CALL_STARTED') {
      const attempt = assertAttemptBinding(command, 'CLAIMED')
      const at = eventTime(command)
      const snapshot = withAttempt(previous, 'CALL_STARTED', { ...attempt, state: 'CALL_STARTED', callStartedAt: at }, at)
      return completed(transitionProposal(command, snapshot, false, 'call_started'), 'call_started')
    }

    const attempt = assertAttemptBinding(command, 'CALL_STARTED')
    const at = eventTime(command)
    if (command.operation === 'RECORD_ACCEPTED') {
      const snapshot = withAttempt(previous, 'ACCEPTED', {
        ...attempt, state: 'ACCEPTED', acceptanceFingerprint: command.acceptanceFingerprint!, terminalAt: at,
      }, at)
      return completed(transitionProposal(command, snapshot, false, 'provider_acceptance_recorded'), 'provider_acceptance_recorded')
    }

    const snapshot = withAttempt(previous, 'RECONCILIATION_REQUIRED', {
      ...attempt,
      state: 'RECONCILIATION_REQUIRED',
      terminalAt: at,
    }, at)
    const reason = command.operation === 'RECORD_REFUSED' ? 'provider_refusal_reconciliation' : 'reconciliation_required'
    return review(transitionProposal(command, snapshot, false, reason), reason)
  } catch (error) {
    return failed('lifecycle_integrity_failure', error)
  }
}

function sameScope(left: FeishuExactRiskScope, event: FeishuNormalizedChannelEvent): boolean {
  return left.accountScopeId === event.accountScopeId
    && left.recipientScopeId === event.recipientScopeId
    && left.sequenceScopeId === event.sequenceScopeId
}

function eventContentFingerprint(event: FeishuNormalizedChannelEvent): string {
  const { eventFingerprint: _ignored, ...content } = event
  void _ignored
  return computeAgentCanonicalFingerprint(content)
}

function riskProposal(
  input: FeishuRiskKernelInput,
  proposedState: FeishuFactState,
  reasonCodes: readonly string[],
  events: readonly FeishuNormalizedChannelEvent[],
): FeishuRiskTransitionProposal {
  const factEvidenceIds = [
    ...input.factEvidenceIds.suppression,
    ...input.factEvidenceIds.replyStop,
    ...input.factEvidenceIds.accountHealth,
  ]
  return sealRiskProposal({
    schemaVersion: 'feishu-risk-transition-proposal/v1', tenantId: input.tenantId,
    previousState: input.previousState, proposedState, reasonCodes: sortedUnique(reasonCodes),
    scope: { ...input.scope }, eventIds: sortedUnique(events.map(({ eventId }) => eventId)),
    evidenceIds: sortedUnique([...factEvidenceIds, ...events.flatMap(({ evidenceIds }) => evidenceIds)]), notAuthorization: true,
  })
}

function firstUnclearFact(input: FeishuRiskKernelInput): { name: string; state: 'UNKNOWN' | 'STALE' } | undefined {
  const facts = [
    ['suppression', input.suppressionState],
    ['reply_stop', input.replyStopState],
    ['account_health', input.accountHealthState],
  ] as const
  for (const [name, state] of facts) if (state === 'UNKNOWN' || state === 'STALE') return { name, state }
  return undefined
}

function firstBlockedFact(input: FeishuRiskKernelInput): string | undefined {
  if (input.suppressionState === 'CURRENT_BLOCKED') return 'suppression_blocked'
  if (input.replyStopState === 'CURRENT_BLOCKED') return 'reply_stop_blocked'
  if (input.accountHealthState === 'CURRENT_BLOCKED') return 'account_health_blocked'
  return undefined
}

export function reduceFeishuRisk(value: unknown): FeishuLifecycleKernelResult {
  const parsed = feishuRiskKernelInputSchema.safeParse(value)
  if (!parsed.success) return failed('input_invalid', parsed.error)
  const input = parsed.data
  try {
    const eventsById = new Map<string, FeishuNormalizedChannelEvent>()
    for (const event of input.events) {
      if (event.tenantId !== input.tenantId) return failed('tenant_conflict', new Error('cross-tenant channel event'))
      if (event.eventFingerprint !== eventContentFingerprint(event)) return failed('event_fingerprint_mismatch', new Error('normalized event fingerprint mismatch'))
      const existing = eventsById.get(event.eventId)
      if (existing && existing.eventFingerprint !== event.eventFingerprint) return failed('event_identity_conflict', new Error('same event ID has changed fingerprint'))
      eventsById.set(event.eventId, event)
    }
    const events = [...eventsById.values()].sort((left, right) => compareUtf16(left.eventId, right.eventId))
    const evidenceIds = sortedUnique([
      ...input.factEvidenceIds.suppression,
      ...input.factEvidenceIds.replyStop,
      ...input.factEvidenceIds.accountHealth,
      ...events.flatMap(({ evidenceIds: ids }) => ids),
    ])
    const evidence = exactEvidenceClosure(input.tenantId, input.asOf, evidenceIds, input.evidenceRefs)
    if (evidence.state === 'STALE') {
      return review(riskProposal(input, 'STALE', ['risk_evidence_stale'], events), 'risk_evidence_stale')
    }

    const asOf = milliseconds(input.asOf)
    for (const event of events) {
      if (milliseconds(event.observedAt) > asOf || milliseconds(event.capturedAt) > asOf) {
        return failed('future_event', new Error('channel event is after caller asOf'))
      }
    }

    const blockedFact = firstBlockedFact(input)
    if (blockedFact) return stopped(riskProposal(input, 'CURRENT_BLOCKED', [blockedFact], []), blockedFact)

    const exactEvents = events.filter((event) => sameScope(input.scope, event))
    const staleEvent = exactEvents.find((event) => event.identityState === 'STALE'
      || (event.expiresAt && milliseconds(event.expiresAt) <= asOf))
    if (staleEvent) return review(riskProposal(input, 'STALE', ['event_stale'], [staleEvent]), 'event_stale')
    const unknownEvent = exactEvents.find((event) => event.identityState === 'UNKNOWN')
    if (unknownEvent) return review(riskProposal(input, 'UNKNOWN', ['event_identity_unknown'], [unknownEvent]), 'event_identity_unknown')

    const hardStop = exactEvents.find((event) => HARD_STOP_EVENTS.has(event.eventType)
      && event.identityState === 'CURRENT_BLOCKED')
    if (hardStop) {
      const reason = `hard_stop_${hardStop.eventType.toLowerCase()}`
      return stopped(riskProposal(input, 'CURRENT_BLOCKED', [reason], [hardStop]), reason)
    }

    const wrongScope = events.find((event) => !sameScope(input.scope, event))
    if (wrongScope) {
      const proposal = riskProposal(input, 'UNKNOWN', ['event_scope_ambiguous'], [])
      return review(proposal, 'event_scope_ambiguous')
    }

    const unclear = firstUnclearFact(input)
    if (unclear) {
      const reason = `${unclear.name}_${unclear.state.toLowerCase()}`
      return review(riskProposal(input, unclear.state, [reason], events), reason)
    }

    const contradictoryHardStop = events.find((event) => HARD_STOP_EVENTS.has(event.eventType))
    if (contradictoryHardStop) {
      return review(riskProposal(input, 'UNKNOWN', ['hard_stop_identity_ambiguous'], [contradictoryHardStop]), 'hard_stop_identity_ambiguous')
    }

    const proposal = riskProposal(input, input.previousState, ['no_material_risk_change'], events)
    return completed(proposal, 'no_material_risk_change')
  } catch (error) {
    return failed('risk_integrity_failure', error)
  }
}
