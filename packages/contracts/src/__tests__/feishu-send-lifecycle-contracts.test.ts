import { describe, expect, it } from 'vitest'

import {
  feishuLifecycleCommandSchema,
  feishuLifecycleKernelResultSchema,
  feishuNormalizedChannelEventSchema,
  feishuRiskKernelInputSchema,
} from '../feishu-send-lifecycle.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const SHA = (value: string) => value.repeat(64)

describe('Feishu send lifecycle contracts', () => {
  it('accepts only opaque approval binding and hashed request identities', () => {
    const command = feishuLifecycleCommandSchema.parse({
      tenantId: TENANT,
      asOf: '2026-08-14T00:00:00.000Z',
      operation: 'PROPOSE_JOB',
      request: {
        idempotencyKeyHash: SHA('a'),
        requestFingerprint: SHA('b'),
        approvalBindingFingerprint: SHA('c'),
        approvalState: 'CURRENT_CLEAR',
        contentFingerprint: SHA('d'),
        audienceFingerprint: SHA('e'),
        channel: 'email',
        scheduleFingerprint: SHA('f'),
        attachmentSetFingerprint: SHA('1'),
        accountScopeId: 'account-1',
        recipientScopeId: 'recipient-1',
        sequenceScopeId: 'sequence-1',
        evidenceIds: ['approval-evidence-1'],
      },
      evidenceRefs: [{
        id: 'approval-evidence-1', tenantId: TENANT, referenceKind: 'human_review',
        sourceType: 'human', sourceId: 'review-receipt-1', claim: 'External review binding is current.',
        capturedAt: '2026-08-13T00:00:00.000Z', expiresAt: '2026-08-15T00:00:00.000Z', confidence: 1,
      }],
    })

    expect(command.request.approvalBindingFingerprint).toBe(SHA('c'))
    expect(() => feishuLifecycleCommandSchema.parse({
      ...command,
      request: { ...command.request, idempotencyKey: 'plaintext-key' },
    })).toThrow()
    expect(() => feishuLifecycleCommandSchema.parse({
      ...command,
      request: { ...command.request, providerPayload: { accepted: true } },
    })).toThrow()
  })

  it('models normalized channel events without provider payload or authorization fields', () => {
    const event = feishuNormalizedChannelEventSchema.parse({
      schemaVersion: 'feishu-channel-event/v1',
      eventId: 'event-1', eventFingerprint: SHA('a'), tenantId: TENANT,
      accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1',
      eventType: 'UNSUBSCRIBE', identityState: 'CURRENT_BLOCKED',
      observedAt: '2026-08-13T00:00:00.000Z', capturedAt: '2026-08-13T00:00:01.000Z',
      evidenceIds: ['event-evidence-1'],
    })
    expect(event.eventType).toBe('UNSUBSCRIBE')
    expect(() => feishuNormalizedChannelEventSchema.parse({ ...event, rawProviderPayload: 'forbidden' })).toThrow()
    expect(() => feishuNormalizedChannelEventSchema.parse({
      ...event,
      observedAt: '2026-08-13T08:00:00.000+08:00',
    })).toThrow(/canonical/i)
    expect(() => feishuNormalizedChannelEventSchema.parse({
      ...event,
      expiresAt: '2026-08-12T23:59:59.999Z',
    })).toThrow(/expiresAt/i)
  })

  it('requires every proposal to be explicitly non-authorizing', () => {
    const result = feishuLifecycleKernelResultSchema.parse({
      status: 'stopped', reasonCode: 'hard_stop', notAuthorization: true,
      proposal: {
        schemaVersion: 'feishu-risk-transition-proposal/v1', proposalId: 'proposal-1',
        fingerprint: SHA('a'), tenantId: TENANT, previousState: 'CURRENT_CLEAR',
        proposedState: 'CURRENT_BLOCKED', reasonCodes: ['unsubscribe'],
        scope: { accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' },
        eventIds: ['event-1'], evidenceIds: ['event-evidence-1'], notAuthorization: true,
      },
      artifacts: [], domainMutations: [],
    })
    expect(result.notAuthorization).toBe(true)
    expect(() => feishuLifecycleKernelResultSchema.parse({ ...result, maySend: true })).toThrow()
    expect(() => feishuLifecycleKernelResultSchema.parse({
      status: 'failed', reasonCode: 'unsafe', notAuthorization: true,
      artifacts: [], domainMutations: [],
      error: { code: 'unsafe', message: 'authorization: Bearer leaked', retryable: false },
    })).toThrow(/sanitized/i)
  })

  it('requires canonical UTC millisecond command and evidence instants', () => {
    const base = feishuLifecycleCommandSchema.parse({
      tenantId: TENANT, asOf: '2026-08-14T00:00:00.000Z', operation: 'PROPOSE_JOB',
      request: {
        idempotencyKeyHash: SHA('a'), requestFingerprint: SHA('b'), approvalBindingFingerprint: SHA('c'),
        approvalState: 'CURRENT_CLEAR', contentFingerprint: SHA('d'), audienceFingerprint: SHA('e'),
        channel: 'email', scheduleFingerprint: SHA('f'), attachmentSetFingerprint: SHA('1'),
        accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1',
        evidenceIds: ['approval-evidence-1'],
      },
      evidenceRefs: [{
        id: 'approval-evidence-1', tenantId: TENANT, referenceKind: 'human_review', sourceType: 'human',
        sourceId: 'review-1', claim: 'Current approval.', capturedAt: '2026-08-13T00:00:00.000Z', confidence: 1,
      }],
    })
    expect(() => feishuLifecycleCommandSchema.parse({ ...base, asOf: '2026-08-14T08:00:00.000+08:00' })).toThrow(/canonical/i)
    expect(() => feishuLifecycleCommandSchema.parse({
      ...base,
      evidenceRefs: [{ ...base.evidenceRefs[0], capturedAt: '2026-08-13T08:00:00.000+08:00' }],
    })).toThrow(/canonical/i)
    expect(() => feishuLifecycleCommandSchema.parse({
      ...base,
      evidenceRefs: [{
        ...base.evidenceRefs[0],
        observedAt: '2026-08-13T00:00:01.000Z',
        expiresAt: '2026-08-13T00:00:00.999Z',
      }],
    })).toThrow(/expiresAt/i)
  })

  it('keeps UNKNOWN and STALE as first-class risk facts', () => {
    for (const state of ['UNKNOWN', 'STALE'] as const) {
      const parsed = feishuRiskKernelInputSchema.parse({
        tenantId: TENANT, asOf: '2026-08-14T00:00:00.000Z', previousState: 'CURRENT_CLEAR',
        scope: { accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' },
        suppressionState: state, replyStopState: 'CURRENT_CLEAR', accountHealthState: 'CURRENT_CLEAR',
        factEvidenceIds: {
          suppression: state === 'STALE' ? ['suppression-stale'] : [],
          replyStop: ['reply-clear'],
          accountHealth: ['health-clear'],
        },
        events: [], evidenceRefs: [
          { id: 'health-clear', tenantId: TENANT, referenceKind: 'canonical_external', sourceType: 'public_business', sourceId: 'health', claim: 'Account health is current.', capturedAt: '2026-08-13T00:00:00.000Z', confidence: 1 },
          { id: 'reply-clear', tenantId: TENANT, referenceKind: 'interaction_event', sourceType: 'interaction_event', sourceId: 'reply-stop', claim: 'Reply-stop state is current.', capturedAt: '2026-08-13T00:00:00.000Z', confidence: 1 },
          ...(state === 'STALE' ? [{ id: 'suppression-stale', tenantId: TENANT, referenceKind: 'canonical_external' as const, sourceType: 'public_business' as const, sourceId: 'suppression', claim: 'Suppression state is stale.', capturedAt: '2026-08-13T00:00:00.000Z', confidence: 1 }] : []),
        ],
      })
      expect(parsed.suppressionState).toBe(state)
    }
  })

  it('requires evidence for every asserted clear or blocked risk fact', () => {
    expect(() => feishuRiskKernelInputSchema.parse({
      tenantId: TENANT, asOf: '2026-08-14T00:00:00.000Z', previousState: 'CURRENT_CLEAR',
      scope: { accountScopeId: 'account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' },
      suppressionState: 'CURRENT_CLEAR', replyStopState: 'CURRENT_CLEAR', accountHealthState: 'CURRENT_CLEAR',
      factEvidenceIds: { suppression: [], replyStop: [], accountHealth: [] }, events: [], evidenceRefs: [],
    })).toThrow(/evidence/i)
  })
})
