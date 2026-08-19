import { describe, expect, it } from 'vitest'

import type {
  FeishuLifecycleCommand,
  FeishuLifecycleSnapshot,
  FeishuNormalizedChannelEvent,
  FeishuRiskKernelInput,
} from '@aivoya/contracts'
import { computeAgentCanonicalFingerprint } from '@aivoya/contracts'

import {
  reduceFeishuRisk,
  reduceFeishuSendLifecycle,
  sanitizeFeishuKernelFailure,
} from './feishu-send-lifecycle.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const SHA = (value: string) => value.repeat(64)
const AS_OF = '2026-08-14T00:00:00.000Z'

function evidence(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, tenantId: TENANT, referenceKind: 'human_review' as const, sourceType: 'human' as const,
    sourceId: `source:${id}`, claim: `Evidence ${id}.`, capturedAt: '2026-08-13T00:00:00.000Z',
    expiresAt: '2026-08-15T00:00:00.000Z', confidence: 1, ...overrides,
  }
}

function request() {
  return {
    idempotencyKeyHash: SHA('a'), requestFingerprint: SHA('b'), approvalBindingFingerprint: SHA('c'),
    approvalState: 'CURRENT_CLEAR' as const, contentFingerprint: SHA('d'), audienceFingerprint: SHA('e'),
    channel: 'email' as const, scheduleFingerprint: SHA('f'), attachmentSetFingerprint: SHA('1'),
    accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1',
    evidenceIds: ['approval-evidence-1'],
  }
}

function command(operation: FeishuLifecycleCommand['operation'], previous?: FeishuLifecycleSnapshot): FeishuLifecycleCommand {
  return {
    tenantId: TENANT, asOf: AS_OF, operation, request: request(),
    evidenceRefs: [evidence('approval-evidence-1')],
    ...(previous ? { previous } : {}),
  }
}

function proposed(): FeishuLifecycleSnapshot {
  const result = reduceFeishuSendLifecycle(command('PROPOSE_JOB'))
  expect(result.status).toBe('completed')
  return result.proposal!.snapshot
}

function resealSnapshot(snapshot: FeishuLifecycleSnapshot, changes: Partial<FeishuLifecycleSnapshot>): FeishuLifecycleSnapshot {
  const { fingerprint: _ignored, ...content } = { ...snapshot, ...changes }
  void _ignored
  return { ...content, fingerprint: computeAgentCanonicalFingerprint(content) }
}

describe('Feishu provider-neutral send lifecycle reducer', () => {
  it('returns an exact replay for the same key and rejects a changed request fingerprint', () => {
    const snapshot = proposed()
    const replay = reduceFeishuSendLifecycle(command('PROPOSE_JOB', snapshot))
    expect(replay.status).toBe('completed')
    expect(replay.proposal?.replayed).toBe(true)
    expect(replay.proposal?.snapshot).toEqual(snapshot)

    const conflict = reduceFeishuSendLifecycle({
      ...command('PROPOSE_JOB', snapshot), request: { ...request(), requestFingerprint: SHA('9') },
    })
    expect(conflict).toMatchObject({ status: 'failed', reasonCode: 'idempotency_conflict', artifacts: [], domainMutations: [] })

    const maskedConflict = reduceFeishuSendLifecycle({
      ...command('PROPOSE_JOB', snapshot),
      request: { ...request(), requestFingerprint: SHA('9'), approvalState: 'UNKNOWN' },
    })
    expect(maskedConflict).toMatchObject({ status: 'failed', reasonCode: 'idempotency_conflict' })
  })

  it('rejects a self-signed previous snapshot whose immutable lifecycle identity was coordinated or changed', () => {
    const snapshot = proposed()
    const coordinated = resealSnapshot(snapshot, { requestFingerprint: SHA('9') })
    const coordinatedResult = reduceFeishuSendLifecycle({
      ...command('PROPOSE_JOB', coordinated), request: { ...request(), requestFingerprint: SHA('9') },
    })
    expect(coordinatedResult).toMatchObject({ status: 'failed', reasonCode: 'lifecycle_identity_conflict' })

    const changedId = resealSnapshot(snapshot, { lifecycleId: 'feishu-lifecycle:forged' })
    expect(reduceFeishuSendLifecycle(command('PROPOSE_JOB', changedId)))
      .toMatchObject({ status: 'failed', reasonCode: 'lifecycle_identity_conflict' })
  })

  it('rejects non-canonical equivalent instants and treats equality expiry as stale', () => {
    const snapshot = proposed()
    const offsetSnapshot = resealSnapshot(snapshot, { updatedAt: '2026-08-14T08:00:00.000+08:00' })
    expect(reduceFeishuSendLifecycle(command('PROPOSE_JOB', offsetSnapshot)))
      .toMatchObject({ status: 'failed', reasonCode: 'input_invalid' })
    expect(reduceFeishuSendLifecycle({
      ...command('PROPOSE_JOB'),
      evidenceRefs: [evidence('approval-evidence-1', { expiresAt: AS_OF })],
    })).toMatchObject({ status: 'needs_review', reasonCode: 'approval_stale' })
  })

  it('increments attempts exactly once and keeps at most one active attempt', () => {
    const snapshot = proposed()
    const claimed = reduceFeishuSendLifecycle({
      ...command('CLAIM_ATTEMPT', snapshot), leaseFingerprint: SHA('2'), eventAt: '2026-08-14T00:00:00.000Z',
    })
    expect(claimed.proposal?.snapshot).toMatchObject({ attemptCount: 1, state: 'CLAIMED' })

    const duplicateClaim = reduceFeishuSendLifecycle({
      ...command('CLAIM_ATTEMPT', claimed.proposal!.snapshot), leaseFingerprint: SHA('3'), eventAt: AS_OF,
    })
    expect(duplicateClaim).toMatchObject({ status: 'stopped', reasonCode: 'active_attempt_exists', artifacts: [] })

    const redelivery = reduceFeishuSendLifecycle(command('QUEUE_REDELIVERY', claimed.proposal!.snapshot))
    expect(redelivery.proposal?.snapshot.attemptCount).toBe(1)
    expect(redelivery.proposal?.replayed).toBe(true)
  })

  it('never retries an accepted attempt', () => {
    const claimed = reduceFeishuSendLifecycle({
      ...command('CLAIM_ATTEMPT', proposed()), leaseFingerprint: SHA('2'), eventAt: AS_OF,
    }).proposal!.snapshot
    const started = reduceFeishuSendLifecycle({
      ...command('MARK_CALL_STARTED', claimed), attemptId: claimed.lastAttempt!.attemptId,
      leaseFingerprint: SHA('2'), eventAt: AS_OF,
    }).proposal!.snapshot
    const accepted = reduceFeishuSendLifecycle({
      ...command('RECORD_ACCEPTED', started), attemptId: started.lastAttempt!.attemptId,
      leaseFingerprint: SHA('2'), acceptanceFingerprint: SHA('7'), eventAt: AS_OF,
    })
    expect(accepted.proposal?.snapshot.state).toBe('ACCEPTED')
    expect(accepted.notAuthorization).toBe(true)

    const retry = reduceFeishuSendLifecycle({
      ...command('CLAIM_ATTEMPT', accepted.proposal!.snapshot), leaseFingerprint: SHA('8'), eventAt: AS_OF,
    })
    expect(retry).toMatchObject({ status: 'stopped', reasonCode: 'accepted_is_terminal', artifacts: [] })
    expect(reduceFeishuSendLifecycle(command('QUEUE_REDELIVERY', accepted.proposal!.snapshot)))
      .toMatchObject({ status: 'completed', reasonCode: 'accepted_terminal_replay' })
  })

  it('replays the exact terminal acceptance and conflicts on a changed acceptance', () => {
    const claimed = reduceFeishuSendLifecycle({ ...command('CLAIM_ATTEMPT', proposed()), leaseFingerprint: SHA('2'), eventAt: AS_OF }).proposal!.snapshot
    const started = reduceFeishuSendLifecycle({ ...command('MARK_CALL_STARTED', claimed), attemptId: claimed.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), eventAt: AS_OF }).proposal!.snapshot
    const accepted = reduceFeishuSendLifecycle({ ...command('RECORD_ACCEPTED', started), attemptId: started.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), acceptanceFingerprint: SHA('7'), eventAt: AS_OF }).proposal!.snapshot

    const replay = reduceFeishuSendLifecycle({ ...command('RECORD_ACCEPTED', accepted), attemptId: accepted.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), acceptanceFingerprint: SHA('7'), eventAt: AS_OF })
    expect(replay).toMatchObject({ status: 'completed', reasonCode: 'acceptance_exact_replay' })
    expect(replay.proposal?.snapshot).toEqual(accepted)

    const conflict = reduceFeishuSendLifecycle({ ...command('RECORD_ACCEPTED', accepted), attemptId: accepted.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), acceptanceFingerprint: SHA('8'), eventAt: AS_OF })
    expect(conflict).toMatchObject({ status: 'failed', reasonCode: 'acceptance_conflict', artifacts: [] })
  })

  it.each(['RECORD_UNCERTAIN', 'LEASE_LOST_AFTER_CALL'] as const)('%s requires reconciliation and blocks a new attempt', (operation) => {
    const claimed = reduceFeishuSendLifecycle({ ...command('CLAIM_ATTEMPT', proposed()), leaseFingerprint: SHA('2'), eventAt: AS_OF }).proposal!.snapshot
    const started = reduceFeishuSendLifecycle({ ...command('MARK_CALL_STARTED', claimed), attemptId: claimed.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), eventAt: AS_OF }).proposal!.snapshot
    const uncertain = reduceFeishuSendLifecycle({ ...command(operation, started), attemptId: started.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), eventAt: AS_OF })
    expect(uncertain).toMatchObject({ status: 'needs_review', reasonCode: 'reconciliation_required', domainMutations: [] })
    expect(uncertain.proposal?.snapshot.state).toBe('RECONCILIATION_REQUIRED')

    const retry = reduceFeishuSendLifecycle({ ...command('CLAIM_ATTEMPT', uncertain.proposal!.snapshot), leaseFingerprint: SHA('3'), eventAt: AS_OF })
    expect(retry).toMatchObject({ status: 'stopped', reasonCode: 'reconciliation_pending', artifacts: [] })
    expect(reduceFeishuSendLifecycle(command('QUEUE_REDELIVERY', uncertain.proposal!.snapshot)))
      .toMatchObject({ status: 'needs_review', reasonCode: 'reconciliation_pending' })
  })

  it('keeps an externally restored STOPPED lifecycle terminal on queue redelivery', () => {
    const stoppedSnapshot = resealSnapshot(proposed(), { state: 'STOPPED' })
    expect(reduceFeishuSendLifecycle(command('QUEUE_REDELIVERY', stoppedSnapshot)))
      .toMatchObject({ status: 'stopped', reasonCode: 'lifecycle_stopped', artifacts: [] })
  })

  it('routes a normalized refusal to reconciliation and rejects a changed lease', () => {
    const claimed = reduceFeishuSendLifecycle({ ...command('CLAIM_ATTEMPT', proposed()), leaseFingerprint: SHA('2'), eventAt: AS_OF }).proposal!.snapshot
    const started = reduceFeishuSendLifecycle({ ...command('MARK_CALL_STARTED', claimed), attemptId: claimed.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), eventAt: AS_OF }).proposal!.snapshot
    const refused = reduceFeishuSendLifecycle({ ...command('RECORD_REFUSED', started), attemptId: started.lastAttempt!.attemptId, leaseFingerprint: SHA('2'), eventAt: AS_OF })
    expect(refused).toMatchObject({ status: 'needs_review', reasonCode: 'provider_refusal_reconciliation' })
    const tampered = reduceFeishuSendLifecycle({ ...command('RECORD_ACCEPTED', started), attemptId: started.lastAttempt!.attemptId, leaseFingerprint: SHA('3'), acceptanceFingerprint: SHA('7'), eventAt: AS_OF })
    expect(tampered).toMatchObject({ status: 'failed', reasonCode: 'lifecycle_integrity_failure', artifacts: [] })
  })

  it('fails closed on UNKNOWN, STALE, future, cross-tenant, and incomplete approval evidence', () => {
    for (const approvalState of ['UNKNOWN', 'STALE', 'CURRENT_BLOCKED'] as const) {
      const result = reduceFeishuSendLifecycle({ ...command('PROPOSE_JOB'), request: { ...request(), approvalState } })
      expect(result.status).toBe(approvalState === 'CURRENT_BLOCKED' ? 'stopped' : 'needs_review')
      expect(result.domainMutations).toEqual([])
    }
    expect(reduceFeishuSendLifecycle({
      ...command('PROPOSE_JOB'), evidenceRefs: [evidence('approval-evidence-1', { tenantId: '22222222-2222-4222-8222-222222222222' })],
    }).status).toBe('failed')
    expect(reduceFeishuSendLifecycle({
      ...command('PROPOSE_JOB'), evidenceRefs: [evidence('approval-evidence-1', { capturedAt: '2026-08-15T00:00:00.000Z' })],
    }).status).toBe('failed')
    expect(reduceFeishuSendLifecycle({ ...command('PROPOSE_JOB'), evidenceRefs: [] }).status).toBe('failed')
  })

  it('is deterministic for identical caller-supplied time and facts', () => {
    const input = command('PROPOSE_JOB')
    expect(reduceFeishuSendLifecycle(input)).toEqual(reduceFeishuSendLifecycle(structuredClone(input)))
  })
})

function channelEvent(eventType: FeishuNormalizedChannelEvent['eventType'], overrides: Record<string, unknown> = {}): FeishuNormalizedChannelEvent {
  const event = {
    schemaVersion: 'feishu-channel-event/v1', eventId: `event-${eventType.toLowerCase()}`,
    tenantId: TENANT, accountScopeId: 'account-1', recipientScopeId: 'recipient-1',
    sequenceScopeId: 'sequence-1', eventType, identityState: 'CURRENT_BLOCKED',
    observedAt: '2026-08-13T00:00:00.000Z', capturedAt: '2026-08-13T00:00:01.000Z',
    evidenceIds: ['event-evidence-1'], ...overrides,
  }
  return { ...event, eventFingerprint: computeAgentCanonicalFingerprint(event) }
}

function riskInput(events: FeishuNormalizedChannelEvent[], overrides: Partial<FeishuRiskKernelInput> = {}): FeishuRiskKernelInput {
  const factEvidenceIds = {
    suppression: ['suppression-clear'],
    replyStop: ['reply-clear'],
    accountHealth: ['health-clear'],
  }
  return {
    tenantId: TENANT, asOf: AS_OF, previousState: 'CURRENT_CLEAR',
    scope: { accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' },
    suppressionState: 'CURRENT_CLEAR', replyStopState: 'CURRENT_CLEAR', accountHealthState: 'CURRENT_CLEAR',
    factEvidenceIds,
    events, evidenceRefs: [
      evidence('event-evidence-1', { referenceKind: 'interaction_event', sourceType: 'interaction_event' }),
      evidence('health-clear', { referenceKind: 'canonical_external', sourceType: 'public_business' }),
      evidence('reply-clear', { referenceKind: 'interaction_event', sourceType: 'interaction_event' }),
      evidence('suppression-clear', { referenceKind: 'interaction_event', sourceType: 'interaction_event' }),
    ].filter((ref) => events.length || ref.id !== 'event-evidence-1').sort((left, right) => left.id.localeCompare(right.id)),
    ...overrides,
  }
}

describe('Feishu hard-stop risk reducer', () => {
  it.each(['QUALIFIED_REPLY', 'UNSUBSCRIBE', 'COMPLAINT', 'HARD_BOUNCE'] as const)('%s hard-stops only the exact scope', (eventType) => {
    const result = reduceFeishuRisk(riskInput([channelEvent(eventType)]))
    expect(result).toMatchObject({ status: 'stopped', reasonCode: `hard_stop_${eventType.toLowerCase()}`, artifacts: [], domainMutations: [], notAuthorization: true })
    expect(result.proposal).toMatchObject({
      proposedState: 'CURRENT_BLOCKED', notAuthorization: true,
      scope: { accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' },
    })
    expect(JSON.stringify(result)).not.toMatch(/maySend|callProvider|scheduleAt/)
  })

  it('deduplicates exact events and rejects conflicting event identity', () => {
    const event = channelEvent('UNSUBSCRIBE')
    const exact = reduceFeishuRisk(riskInput([event, structuredClone(event)]))
    expect(exact.proposal?.eventIds).toEqual([event.eventId])

    const changedContent = { ...event, eventType: 'COMPLAINT' as const }
    const { eventFingerprint: _ignored, ...changedFingerprintContent } = changedContent
    void _ignored
    const conflictingEvent = {
      ...changedContent,
      eventFingerprint: computeAgentCanonicalFingerprint(changedFingerprintContent),
    }
    const conflict = reduceFeishuRisk(riskInput([event, conflictingEvent]))
    expect(conflict).toMatchObject({ status: 'failed', reasonCode: 'event_identity_conflict', artifacts: [] })
  })

  it('does not broaden a recipient stop to a different scope', () => {
    const event = channelEvent('UNSUBSCRIBE', { recipientScopeId: 'recipient-2' })
    const result = reduceFeishuRisk(riskInput([event]))
    expect(result).toMatchObject({ status: 'needs_review', reasonCode: 'event_scope_ambiguous', domainMutations: [] })
    expect(result.proposal?.scope).toEqual({ accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' })
  })

  it('does not let an unrelated event mask a current exact-scope block or hard stop', () => {
    const unrelated = channelEvent('OPENED', { eventId: 'event-unrelated', recipientScopeId: 'recipient-2' })
    const base = riskInput([unrelated])
    const blockedFact = reduceFeishuRisk({ ...base, suppressionState: 'CURRENT_BLOCKED' })
    expect(blockedFact).toMatchObject({ status: 'stopped', reasonCode: 'suppression_blocked' })

    const exactStop = channelEvent('UNSUBSCRIBE')
    const hardStop = reduceFeishuRisk(riskInput([unrelated, exactStop]))
    expect(hardStop).toMatchObject({ status: 'stopped', reasonCode: 'hard_stop_unsubscribe' })
    expect(hardStop.proposal?.eventIds).toEqual([exactStop.eventId])
  })

  it.each(['UNKNOWN', 'STALE'] as const)('preserves %s instead of treating it as clear', (state) => {
    const base = riskInput([])
    const result = reduceFeishuRisk({
      ...base,
      suppressionState: state,
      factEvidenceIds: { ...base.factEvidenceIds, suppression: state === 'UNKNOWN' ? [] : ['suppression-clear'] },
      evidenceRefs: base.evidenceRefs.filter((ref) => state !== 'UNKNOWN' || ref.id !== 'suppression-clear'),
    })
    expect(result).toMatchObject({ status: 'needs_review', reasonCode: `suppression_${state.toLowerCase()}`, domainMutations: [] })
    expect(result.proposal?.proposedState).toBe(state)
  })

  it('routes stale evidence to review before applying a hard stop', () => {
    const event = channelEvent('UNSUBSCRIBE')
    const input = riskInput([event])
    input.evidenceRefs = input.evidenceRefs.map((ref) => ref.id === 'event-evidence-1'
      ? evidence(ref.id, { referenceKind: 'interaction_event', sourceType: 'interaction_event', expiresAt: '2026-08-13T12:00:00.000Z' })
      : ref)
    const result = reduceFeishuRisk(input)
    expect(result).toMatchObject({ status: 'needs_review', reasonCode: 'risk_evidence_stale', domainMutations: [] })
    expect(result.proposal?.proposedState).toBe('STALE')
  })

  it('treats an event expiring exactly at asOf as stale', () => {
    const event = channelEvent('UNSUBSCRIBE', { expiresAt: AS_OF })
    expect(reduceFeishuRisk(riskInput([event])))
      .toMatchObject({ status: 'needs_review', reasonCode: 'event_stale' })
  })

  it('returns a deterministic completed proposal when no material event exists', () => {
    const input = riskInput([])
    const first = reduceFeishuRisk(input)
    expect(first).toMatchObject({ status: 'completed', reasonCode: 'no_material_risk_change', notAuthorization: true })
    expect(reduceFeishuRisk(structuredClone(input))).toEqual(first)
  })

  it('rejects future and cross-tenant evidence and events', () => {
    const future = channelEvent('UNSUBSCRIBE', { capturedAt: '2026-08-15T00:00:00.000Z' })
    expect(reduceFeishuRisk(riskInput([future])).status).toBe('failed')
    const foreign = channelEvent('UNSUBSCRIBE', { tenantId: '22222222-2222-4222-8222-222222222222' })
    expect(reduceFeishuRisk(riskInput([foreign])).status).toBe('failed')
  })

  it('sanitizes failures without leaking credentials or plaintext keys', () => {
    const failure = sanitizeFeishuKernelFailure(new Error('authorization: Bearer abc api_key=topsecret idempotencyKey=plain'))
    expect(failure).not.toContain('abc')
    expect(failure).not.toContain('topsecret')
    expect(failure).not.toContain('plain')
  })
})
