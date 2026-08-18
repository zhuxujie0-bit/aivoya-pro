import { describe, expect, it } from 'vitest'

import {
  PortError,
  computePortRequestFingerprint,
  createRecordedPortBackend,
  invokePort,
  type PortCallContext,
} from '../port-contract.js'
import { outreachSendPort, type ChannelSendRequest } from './outreach-send.port.js'

const TENANT = '11111111-1111-4111-8111-111111111111'

function context(overrides: Partial<PortCallContext> = {}): PortCallContext {
  return {
    tenantId: TENANT,
    requestId: 'req-1',
    skillRunId: 'skill-run-1',
    workflowRunId: 'workflow-run-1',
    idempotencyKey: 'idem-1',
    asOf: '2026-08-17T00:00:00.000Z',
    signal: new AbortController().signal,
    allowExternalSideEffects: true,
    ...overrides,
  }
}

function request(overrides: Partial<ChannelSendRequest> = {}): ChannelSendRequest {
  return {
    channel: 'email',
    accountRef: 'account-1',
    recipientRef: 'buyer@example.invalid',
    contentVersion: '1.0.0',
    renderedBodyFingerprint: 'a'.repeat(64),
    subjectFingerprint: 'b'.repeat(64),
    approvalRef: {
      reviewId: 'review-1',
      audienceHash: 'c'.repeat(16),
      scheduleHash: 'd'.repeat(16),
    },
    idempotencyKey: 'send-1',
    ...overrides,
  }
}

async function send(req: ChannelSendRequest, raw: Record<string, unknown>, ctx = context()) {
  const fingerprint = computePortRequestFingerprint(outreachSendPort, ctx, req)
  const backend = createRecordedPortBackend({ [fingerprint]: raw })
  return invokePort(outreachSendPort, ctx, req, backend)
}

describe('outreach.send normalises four unrelated provider shapes', () => {
  it('reads the Mailpit acceptance id out of `ID`', async () => {
    const result = await send(request(), { ID: 'mp-0001' })
    expect(result.response).toEqual({
      acceptance: 'accepted',
      providerAcceptanceId: 'mp-0001',
      refusalCode: null,
      retryable: false,
      unreachableRecipients: [],
    })
  })

  it('reads the WhatsApp acceptance id out of `messages[0].id`', async () => {
    const result = await send(
      request({ channel: 'whatsapp', recipientRef: '+10000000000' }),
      {
        messaging_product: 'whatsapp',
        contacts: [{ input: '+10000000000', wa_id: '10000000000' }],
        messages: [{ id: 'wamid.ABC' }],
      },
    )
    expect(result.response.acceptance).toBe('accepted')
    expect(result.response.providerAcceptanceId).toBe('wamid.ABC')
  })

  it('reads the LinkedIn acceptance id out of the invitation URN and treats PENDING as accepted', async () => {
    const result = await send(
      request({ channel: 'linkedin', recipientRef: 'urn:li:person:P1' }),
      {
        created: 1786901400000,
        id: 'urn:li:invitation:INV1',
        invitee: 'urn:li:person:P1',
        inviter: 'urn:li:person:P0',
        lastModified: 1786901401000,
        sentAt: 1786901401000,
        state: 'PENDING',
      },
    )
    // PENDING means the invitation reached the invitee and awaits their decision.
    // That is provider acceptance, which is the only thing this port reports on.
    expect(result.response.acceptance).toBe('accepted')
    expect(result.response.providerAcceptanceId).toBe('urn:li:invitation:INV1')
  })

  it('reads the WeCom acceptance id out of `msgid` when errcode is 0', async () => {
    const result = await send(
      request({ channel: 'wecom', recipientRef: 'UserID1' }),
      {
        errcode: 0,
        errmsg: 'ok',
        invaliduser: '',
        invalidparty: '',
        invalidtag: '',
        unlicenseduser: '',
        msgid: 'MSGID-1',
      },
    )
    expect(result.response.acceptance).toBe('accepted')
    expect(result.response.providerAcceptanceId).toBe('MSGID-1')
    expect(result.response.unreachableRecipients).toEqual([])
  })
})

describe('partial delivery is not success', () => {
  it('downgrades WeCom to uncertain when some recipients were invalid despite errcode 0', async () => {
    const result = await send(
      request({ channel: 'wecom', recipientRef: 'UserID1|UserID2' }),
      {
        errcode: 0,
        errmsg: 'ok',
        invaliduser: 'UserID2',
        invalidparty: '',
        invalidtag: '',
        unlicenseduser: '',
        msgid: 'MSGID-2',
      },
    )
    expect(result.response.acceptance).toBe('uncertain')
    expect(result.response.unreachableRecipients).toEqual(['UserID2'])
    // The message id still exists and must be preserved: reconciliation needs it.
    expect(result.response.providerAcceptanceId).toBe('MSGID-2')
  })

  it('also counts unlicensed WeCom users as unreachable', async () => {
    const result = await send(
      request({ channel: 'wecom', recipientRef: 'UserID1|UserID3' }),
      {
        errcode: 0,
        errmsg: 'ok',
        invaliduser: '',
        invalidparty: '',
        invalidtag: '',
        unlicenseduser: 'UserID3',
        msgid: 'MSGID-3',
      },
    )
    expect(result.response.acceptance).toBe('uncertain')
    expect(result.response.unreachableRecipients).toEqual(['UserID3'])
  })
})

describe('refusals normalise to vendor-neutral codes', () => {
  it('maps WeCom 82001 (no valid recipient) to RECIPIENT_INVALID and marks it non-retryable', async () => {
    const result = await send(
      request({ channel: 'wecom' }),
      { errcode: 82001, errmsg: 'empty party result, hint: [...]' },
    )
    expect(result.response.acceptance).toBe('refused')
    expect(result.response.refusalCode).toBe('RECIPIENT_INVALID')
    expect(result.response.retryable).toBe(false)
    expect(result.response.providerAcceptanceId).toBeNull()
  })

  it('maps WeCom 45009 (api freq out of limit) to RATE_LIMITED and marks it retryable', async () => {
    const result = await send(
      request({ channel: 'wecom' }),
      { errcode: 45009, errmsg: 'api freq out of limit' },
    )
    expect(result.response.refusalCode).toBe('RATE_LIMITED')
    expect(result.response.retryable).toBe(true)
  })

  it('maps WeCom 40014 (invalid access_token) to AUTH_FAILED without echoing the token', async () => {
    const result = await send(
      request({ channel: 'wecom' }),
      { errcode: 40014, errmsg: 'invalid access_token, hint: [REDACTED]' },
    )
    expect(result.response.refusalCode).toBe('AUTH_FAILED')
    expect(JSON.stringify(result.response)).not.toContain('access_token')
  })

  it('maps a WhatsApp error envelope to a normalised code', async () => {
    const result = await send(
      request({ channel: 'whatsapp' }),
      {
        error: {
          message: 'Unsupported post request',
          type: 'OAuthException',
          code: 131_026,
          error_data: { messaging_product: 'whatsapp', details: 'Message undeliverable' },
        },
      },
    )
    expect(result.response.acceptance).toBe('refused')
    expect(result.response.refusalCode).toBe('RECIPIENT_INVALID')
  })

  it('maps an SMTP 5xx enhanced status to a permanent refusal', async () => {
    const result = await send(
      request(),
      { Error: '550 5.1.1 <buyer@example.invalid>: Recipient address rejected' },
    )
    expect(result.response.acceptance).toBe('refused')
    expect(result.response.refusalCode).toBe('RECIPIENT_INVALID')
    expect(result.response.retryable).toBe(false)
  })

  it('maps an SMTP 4xx enhanced status to a retryable refusal', async () => {
    const result = await send(
      request(),
      { Error: '451 4.3.0 Temporary server error, please retry' },
    )
    expect(result.response.refusalCode).toBe('CHANNEL_UNAVAILABLE')
    expect(result.response.retryable).toBe(true)
  })

  it('falls back to UNKNOWN rather than guessing, and keeps it retryable', async () => {
    const result = await send(request({ channel: 'wecom' }), { errcode: 999_999, errmsg: 'brand new failure' })
    expect(result.response.refusalCode).toBe('UNKNOWN')
    expect(result.response.retryable).toBe(true)
  })
})

describe('the port refuses to guess', () => {
  it('rejects a response that matches no known shape for the channel', async () => {
    await expect(send(request({ channel: 'whatsapp' }), { totally: 'unrelated' }))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('never reports accepted without a provider acceptance id', async () => {
    await expect(send(request({ channel: 'whatsapp' }), { messaging_product: 'whatsapp', messages: [{}] }))
      .rejects.toBeInstanceOf(PortError)
  })

  it('rejects a request whose rendered body fingerprint is not a sha256', async () => {
    await expect(send(request({ renderedBodyFingerprint: 'short' }), { ID: 'mp-1' }))
      .rejects.toMatchObject({ code: 'PORT_INPUT_REJECTED' })
  })

  it('refuses the whole call when the run has not opted into external side effects', async () => {
    await expect(send(request(), { ID: 'mp-1' }, context({ allowExternalSideEffects: false })))
      .rejects.toMatchObject({ code: 'PORT_SIDE_EFFECT_FORBIDDEN' })
  })
})

describe('the request never carries the approved body itself', () => {
  it('exposes only fingerprints and references, so a Skill cannot edit approved content in flight', () => {
    const shape = Object.keys(request()).sort()
    expect(shape).toEqual([
      'accountRef', 'approvalRef', 'channel', 'contentVersion', 'idempotencyKey',
      'recipientRef', 'renderedBodyFingerprint', 'subjectFingerprint',
    ])
    expect(shape).not.toContain('body')
    expect(shape).not.toContain('subject')
    expect(shape).not.toContain('attachments')
  })

  it('binds the fingerprint to the approval, so re-approving changes the recorded lookup', () => {
    const ctx = context()
    const base = request()
    const reapproved = request({ approvalRef: { ...base.approvalRef, reviewId: 'review-2' } })
    expect(computePortRequestFingerprint(outreachSendPort, ctx, reapproved))
      .not.toBe(computePortRequestFingerprint(outreachSendPort, ctx, base))
  })
})
