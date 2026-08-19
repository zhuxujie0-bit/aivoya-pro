import { describe, expect, it } from 'vitest'

import type {
  FeishuLifecycleCommand,
  FeishuLifecycleKernelResult,
  FeishuLifecycleSnapshot,
} from '@aivoya/contracts'

import { reduceFeishuSendLifecycle } from './feishu-send-lifecycle.js'
import {
  computeSmtpAudienceFingerprint,
  computeSmtpContentFingerprint,
  deliverApprovedSend,
  isLoopbackSmtpHost,
  type SmtpOutboundMessage,
  type SmtpOutboundSettings,
  type SmtpOutboundTransport,
  type SmtpSendReceipt,
} from './smtp-outbound-port.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const SHA = (value: string) => value.repeat(64)
const AS_OF = '2026-08-14T00:00:00.000Z'
const LEASE = SHA('2')

const MESSAGE: SmtpOutboundMessage = {
  from: 'chijie@aivoya.local',
  to: 'buyer@aivoya.local',
  subject: 'Aivoya outbound port check',
  text: 'This body is the one the lifecycle fingerprint was taken over.',
}

const MAILPIT: SmtpOutboundSettings = { host: '127.0.0.1', port: 1025, secure: false }

const RECEIPT: SmtpSendReceipt = {
  messageId: '<stub@aivoya.local>',
  accepted: ['buyer@aivoya.local'],
  rejected: [],
}

function evidence() {
  return {
    id: 'approval-evidence-1',
    tenantId: TENANT,
    referenceKind: 'human_review' as const,
    sourceType: 'human' as const,
    sourceId: 'source:approval-evidence-1',
    claim: 'A human approved this outbound message.',
    capturedAt: '2026-08-13T00:00:00.000Z',
    expiresAt: '2026-08-15T00:00:00.000Z',
    confidence: 1,
  }
}

function request(message: SmtpOutboundMessage) {
  return {
    idempotencyKeyHash: SHA('a'),
    requestFingerprint: SHA('b'),
    approvalBindingFingerprint: SHA('c'),
    approvalState: 'CURRENT_CLEAR' as const,
    contentFingerprint: computeSmtpContentFingerprint(message),
    audienceFingerprint: computeSmtpAudienceFingerprint(message),
    channel: 'email' as const,
    scheduleFingerprint: SHA('f'),
    attachmentSetFingerprint: SHA('1'),
    accountScopeId: 'account-1',
    recipientScopeId: 'recipient-1',
    sequenceScopeId: 'sequence-1',
    evidenceIds: ['approval-evidence-1'],
  }
}

function command(
  operation: FeishuLifecycleCommand['operation'],
  previous?: FeishuLifecycleSnapshot,
  message: SmtpOutboundMessage = MESSAGE,
): FeishuLifecycleCommand {
  return {
    tenantId: TENANT,
    asOf: AS_OF,
    operation,
    request: request(message),
    evidenceRefs: [evidence()],
    ...(previous ? { previous } : {}),
  }
}

function snapshotOf(result: FeishuLifecycleKernelResult): FeishuLifecycleSnapshot {
  const proposal = result.proposal
  if (!proposal || !('snapshot' in proposal)) {
    throw new Error('expected a send-transition proposal, got ' + result.reasonCode)
  }
  return proposal.snapshot
}

/** Drives the real reducer PROPOSED -> CLAIMED -> CALL_STARTED. */
function callStarted(message: SmtpOutboundMessage = MESSAGE): FeishuLifecycleKernelResult {
  const proposed = snapshotOf(reduceFeishuSendLifecycle(command('PROPOSE_JOB', undefined, message)))
  const claimed = snapshotOf(reduceFeishuSendLifecycle({
    ...command('CLAIM_ATTEMPT', proposed, message),
    leaseFingerprint: LEASE,
    eventAt: AS_OF,
  }))
  return reduceFeishuSendLifecycle({
    ...command('MARK_CALL_STARTED', claimed, message),
    attemptId: claimed.lastAttempt!.attemptId,
    leaseFingerprint: LEASE,
    eventAt: AS_OF,
  })
}

function countingTransport(receipt: SmtpSendReceipt = RECEIPT) {
  const calls: SmtpOutboundMessage[] = []
  const transport: SmtpOutboundTransport = {
    async send(_settings, message) {
      calls.push(message)
      return receipt
    },
  }
  return { calls, transport }
}

describe('loopback confinement', () => {
  it.each([
    ['127.0.0.1', true],
    ['127.1.2.3', true],
    ['localhost', true],
    ['LOCALHOST', true],
    ['::1', true],
    ['[::1]', true],
    ['smtp.gmail.com', false],
    ['127.0.0.1.example.com', false],
    ['localhost.example.com', false],
    ['0.0.0.0', false],
    ['192.168.1.10', false],
    ['2130706433', false],
    ['::ffff:127.0.0.1', false],
    ['', false],
  ] as const)('treats %s as loopback=%s', (host, expected) => {
    expect(isLoopbackSmtpHost(host)).toBe(expected)
  })

  it('refuses a non-loopback host and never reaches the transport', async () => {
    const { calls, transport } = countingTransport()

    const result = await deliverApprovedSend({
      result: callStarted(),
      message: MESSAGE,
      settings: { host: 'smtp.gmail.com', port: 465, secure: true },
    }, transport)

    expect(result.status).toBe('refused')
    expect(result.reasonCode).toBe('smtp_host_not_loopback')
    expect(result.error).toMatchObject({ code: 'smtp_host_not_loopback', retryable: false })
    expect(calls).toEqual([])
  })

  it('refuses a hostname that only looks loopback', async () => {
    const { calls, transport } = countingTransport()

    const result = await deliverApprovedSend({
      result: callStarted(),
      message: MESSAGE,
      settings: { host: 'localhost.attacker.example', port: 1025, secure: false },
    }, transport)

    expect(result).toMatchObject({ status: 'refused', reasonCode: 'smtp_host_not_loopback' })
    expect(calls).toEqual([])
  })
})

describe('kernel binding', () => {
  it('refuses a lifecycle that has not started its provider call', async () => {
    const { calls, transport } = countingTransport()
    const proposed = reduceFeishuSendLifecycle(command('PROPOSE_JOB'))

    const result = await deliverApprovedSend({ result: proposed, message: MESSAGE, settings: MAILPIT }, transport)

    expect(result).toMatchObject({ status: 'refused', reasonCode: 'lifecycle_state_not_sendable' })
    expect(calls).toEqual([])
  })

  it('refuses a body the approval never covered', async () => {
    const { calls, transport } = countingTransport()

    const result = await deliverApprovedSend({
      result: callStarted(),
      message: { ...MESSAGE, text: 'Swapped body after approval.' },
      settings: MAILPIT,
    }, transport)

    expect(result).toMatchObject({ status: 'refused', reasonCode: 'content_binding_mismatch' })
    expect(calls).toEqual([])
  })

  it('refuses a recipient the approval never covered', async () => {
    const { calls, transport } = countingTransport()

    const result = await deliverApprovedSend({
      result: callStarted(),
      message: { ...MESSAGE, to: 'someone-else@aivoya.local' },
      settings: MAILPIT,
    }, transport)

    expect(result).toMatchObject({ status: 'refused', reasonCode: 'audience_binding_mismatch' })
    expect(calls).toEqual([])
  })

  it('delivers a bound message and hands the kernel an acceptance it accepts', async () => {
    const { calls, transport } = countingTransport()
    const started = callStarted()

    const result = await deliverApprovedSend({ result: started, message: MESSAGE, settings: MAILPIT }, transport)

    expect(result).toMatchObject({ status: 'delivered', reasonCode: 'provider_accepted' })
    expect(calls).toEqual([MESSAGE])
    expect(result.acceptanceFingerprint).toMatch(/^[0-9a-f]{64}$/)

    const snapshot = snapshotOf(started)
    const accepted = reduceFeishuSendLifecycle({
      ...command('RECORD_ACCEPTED', snapshot),
      attemptId: snapshot.lastAttempt!.attemptId,
      leaseFingerprint: LEASE,
      acceptanceFingerprint: result.acceptanceFingerprint!,
      eventAt: AS_OF,
    })
    expect(accepted).toMatchObject({ status: 'completed', reasonCode: 'provider_acceptance_recorded' })
    expect(snapshotOf(accepted).state).toBe('ACCEPTED')
  })
})

describe('failure shape', () => {
  it('returns a failed value instead of throwing when the socket dies', async () => {
    const transport: SmtpOutboundTransport = {
      async send() {
        throw new Error('connect ECONNREFUSED 127.0.0.1:1025')
      },
    }

    const result = await deliverApprovedSend({ result: callStarted(), message: MESSAGE, settings: MAILPIT }, transport)

    expect(result.status).toBe('failed')
    expect(result.reasonCode).toBe('smtp_delivery_failed')
    expect(result.error).toMatchObject({ code: 'smtp_delivery_failed', retryable: false })
  })

  it('returns a failed value when the provider rejects the recipient', async () => {
    const { transport } = countingTransport({ messageId: '<x@aivoya.local>', accepted: [], rejected: ['buyer@aivoya.local'] })

    const result = await deliverApprovedSend({ result: callStarted(), message: MESSAGE, settings: MAILPIT }, transport)

    expect(result).toMatchObject({ status: 'failed', reasonCode: 'smtp_recipients_rejected' })
  })

  it('refuses an unusable port before any transport call', async () => {
    const { calls, transport } = countingTransport()

    const result = await deliverApprovedSend({
      result: callStarted(),
      message: MESSAGE,
      settings: { host: '127.0.0.1', port: 0, secure: false },
    }, transport)

    expect(result).toMatchObject({ status: 'refused', reasonCode: 'smtp_port_invalid' })
    expect(calls).toEqual([])
  })
})
