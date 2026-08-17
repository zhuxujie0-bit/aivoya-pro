import { generateKeyPairSync, sign as signBytes } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  approvalSigningPayload,
  evaluateApprovalForAction,
  humanApprovalDecisionSchema,
  pendingApprovalSchema,
  verifyApprovalSignature,
} from './approval-state.js'

/** Stands in for the approval console: it holds the private key, the verifier only gets the public one. */
const CONSOLE = generateKeyPairSync('ed25519')
const CONSOLE_PUBLIC_PEM = CONSOLE.publicKey.export({ type: 'spki', format: 'pem' }).toString()
const OTHER_CONSOLE = generateKeyPairSync('ed25519')

function signedBy(key: typeof CONSOLE.privateKey, content: Record<string, unknown>): Record<string, unknown> {
  const signature = signBytes(
    null,
    Buffer.from(approvalSigningPayload(content as never), 'utf8'),
    key,
  ).toString('base64')
  return { ...content, signature }
}

const TENANT = '11111111-1111-4111-8111-111111111111'
const HUMAN = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-08-17T12:00:00.000Z'

function bindings(overrides: Record<string, unknown> = {}) {
  return {
    contentVersion: 'content/7',
    audienceHash: 'a'.repeat(64),
    scheduleHash: 'b'.repeat(64),
    channel: 'email',
    idempotencyKey: 'send-2026-08-17-batch-3',
    ...overrides,
  }
}

function pending(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 'pending-approval/v1',
    reviewId: 'review-1',
    tenantId: TENANT,
    requestedAt: '2026-08-17T09:00:00.000Z',
    requestedBy: 'shouheng/request-send-approval',
    ...bindings(),
    summary: {
      whatIsBeingSent: 'First contact email to 12 buyers in the cement filtration segment.',
      recipientCount: 12,
      subjectLine: 'Cartridge filters rated for cement kiln dust',
      firstLines: 'We supply dust collector cartridges tested to 220 g/Nm3 inlet loading.',
      checksSummary: '18 of 18 pre-send checks current, none blocking.',
    },
    ...overrides,
  }
}

function unsignedDecision(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 'human-approval-decision/v1',
    reviewId: 'review-1',
    tenantId: TENANT,
    decision: 'approved',
    approvedBy: HUMAN,
    approvedAt: '2026-08-17T10:00:00.000Z',
    expiresAt: '2026-08-18T10:00:00.000Z',
    reason: 'Checked the claims against the certificate; recipients look right.',
    ...bindings(),
    ...overrides,
  }
}

function decision(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return signedBy(CONSOLE.privateKey, unsignedDecision(overrides))
}

function evaluate(overrides: { decision?: Record<string, unknown>; action?: Record<string, unknown>; asOf?: string } = {}) {
  return evaluateApprovalForAction({
    decision: humanApprovalDecisionSchema.parse(
      signedBy(CONSOLE.privateKey, { ...unsignedDecision(), ...overrides.decision }),
    ),
    action: { tenantId: TENANT, ...bindings(), ...overrides.action },
    asOf: overrides.asOf ?? NOW,
    consolePublicKeyPem: CONSOLE_PUBLIC_PEM,
  })
}

describe('only a person can produce an approval', () => {
  it('has no way for a request to carry its own decision', () => {
    // The Agent may ask. It may not answer. If the request shape could hold a decision, the
    // approval chain would be a formality the Agent fills in for itself.
    const withDecision = { ...pending(), decision: 'approved', approvedBy: HUMAN }
    expect(pendingApprovalSchema.safeParse(withDecision).success).toBe(false)
    expect(pendingApprovalSchema.safeParse(pending()).success).toBe(true)
  })

  it('refuses a decision with no person attached to it', () => {
    const headless = decision()
    delete headless.approvedBy
    expect(humanApprovalDecisionSchema.safeParse(headless).success).toBe(false)
  })

  it('refuses a decision that names an Agent rather than a person', () => {
    expect(humanApprovalDecisionSchema.safeParse(decision({ approvedBy: 'shouheng/request-send-approval' })).success).toBe(false)
    expect(humanApprovalDecisionSchema.safeParse(decision({ approvedBy: 'yida/execute-channel-send' })).success).toBe(false)
  })

  it('accepts whatever a person actually calls themselves', () => {
    // The first person to use this typed a label they recognised. Demanding an account identity
    // that no system issues yet turned their decision into a record the contract refused, with
    // nothing on screen to say so. What has to be excluded is a Skill signing for itself.
    for (const signature of ['test8.17.11.34', '铭哥', 'eric.mingle', '22222222-2222-4222-8222-222222222222']) {
      expect(humanApprovalDecisionSchema.safeParse(decision({ approvedBy: signature })).success).toBe(true)
    }
    expect(humanApprovalDecisionSchema.safeParse(decision({ approvedBy: ' ' })).success).toBe(false)
  })

  it('requires a reason for a rejection, so the next draft has something to answer', () => {
    expect(humanApprovalDecisionSchema.safeParse(decision({ decision: 'rejected', reason: undefined })).success).toBe(false)
    expect(humanApprovalDecisionSchema.safeParse(decision({ decision: 'rejected' })).success).toBe(true)
  })
})

describe('an approval covers exactly what was shown to the person', () => {
  it('applies when nothing about the send has moved', () => {
    expect(evaluate()).toEqual({ applicable: true })
  })

  it('stops applying when the content changed after it was approved', () => {
    // The gap this closes: an approval granted for one draft stayed valid while the draft was
    // rewritten underneath it.
    expect(evaluate({ action: { contentVersion: 'content/8' } })).toMatchObject({
      applicable: false,
      reasonCode: 'CONTENT_CHANGED',
    })
  })

  it('stops applying when the audience changed', () => {
    expect(evaluate({ action: { audienceHash: 'c'.repeat(64) } })).toMatchObject({
      applicable: false,
      reasonCode: 'AUDIENCE_CHANGED',
    })
  })

  it('stops applying when the send time changed', () => {
    expect(evaluate({ action: { scheduleHash: 'd'.repeat(64) } })).toMatchObject({
      applicable: false,
      reasonCode: 'SCHEDULE_CHANGED',
    })
  })

  it('stops applying when the channel changed', () => {
    expect(evaluate({ action: { channel: 'whatsapp' } })).toMatchObject({
      applicable: false,
      reasonCode: 'CHANNEL_CHANGED',
    })
  })

  it('stops applying when the send is not the one the approval was keyed to', () => {
    expect(evaluate({ action: { idempotencyKey: 'send-2026-08-18-batch-1' } })).toMatchObject({
      applicable: false,
      reasonCode: 'IDEMPOTENCY_MISMATCH',
    })
  })
})

describe('an approval is a window and can be taken back', () => {
  it('stops applying once it has expired', () => {
    expect(evaluate({ asOf: '2026-08-19T00:00:00.000Z' })).toMatchObject({
      applicable: false,
      reasonCode: 'EXPIRED',
    })
  })

  it('stops applying the moment it is revoked, even inside its window', () => {
    expect(evaluate({
      decision: { revokedAt: '2026-08-17T11:00:00.000Z' },
      asOf: NOW,
    })).toMatchObject({ applicable: false, reasonCode: 'REVOKED' })
  })

  it('does not apply a revocation that has not happened yet', () => {
    expect(evaluate({ decision: { revokedAt: '2026-08-17T13:00:00.000Z' }, asOf: NOW })).toEqual({ applicable: true })
  })

  it('never lets a rejection read as permission', () => {
    expect(evaluate({ decision: { decision: 'rejected' } })).toMatchObject({
      applicable: false,
      reasonCode: 'NOT_APPROVED',
    })
  })
})

describe('an approval belongs to one account', () => {
  it('refuses to cover an action in another account', () => {
    expect(evaluate({ action: { tenantId: '33333333-3333-4333-8333-333333333333' } })).toMatchObject({
      applicable: false,
      reasonCode: 'WRONG_TENANT',
    })
  })

  it('will not parse a decision whose account is missing', () => {
    const untenanted = decision()
    delete untenanted.tenantId
    expect(humanApprovalDecisionSchema.safeParse(untenanted).success).toBe(false)
  })
})

describe('a decision has to have come from the console', () => {
  it('refuses one that carries no valid signature', () => {
    // The finding: a hand-written decision dropped straight into the queue parsed cleanly, said
    // yes, and the console itself reported the request as decided. Nothing checked where it came
    // from.
    const forged = { ...unsignedDecision(), signature: Buffer.from('not-a-signature').toString('base64') }
    expect(evaluateApprovalForAction({
      decision: humanApprovalDecisionSchema.parse(forged),
      action: { tenantId: TENANT, ...bindings() },
      asOf: NOW,
      consolePublicKeyPem: CONSOLE_PUBLIC_PEM,
    })).toMatchObject({ applicable: false, reasonCode: 'UNSIGNED_OR_FORGED' })
  })

  it('refuses one signed by a different console', () => {
    const elsewhere = signedBy(OTHER_CONSOLE.privateKey, unsignedDecision())
    expect(evaluateApprovalForAction({
      decision: humanApprovalDecisionSchema.parse(elsewhere),
      action: { tenantId: TENANT, ...bindings() },
      asOf: NOW,
      consolePublicKeyPem: CONSOLE_PUBLIC_PEM,
    })).toMatchObject({ applicable: false, reasonCode: 'UNSIGNED_OR_FORGED' })
  })

  it('refuses one whose content changed after it was signed', () => {
    // An approval that could be edited afterwards would be no better than one never signed.
    const signed = decision()
    const edited = { ...signed, audienceHash: 'f'.repeat(64) }
    expect(evaluateApprovalForAction({
      decision: humanApprovalDecisionSchema.parse(edited),
      action: { tenantId: TENANT, ...bindings({ audienceHash: 'f'.repeat(64) }) },
      asOf: NOW,
      consolePublicKeyPem: CONSOLE_PUBLIC_PEM,
    })).toMatchObject({ applicable: false, reasonCode: 'UNSIGNED_OR_FORGED' })
  })

  it('accepts one the console really produced', () => {
    expect(verifyApprovalSignature(
      humanApprovalDecisionSchema.parse(decision()) as never,
      CONSOLE_PUBLIC_PEM,
    )).toBe(true)
  })

  it('checks origin before anything else, so a forgery is never reported as merely expired', () => {
    const forged = { ...unsignedDecision(), signature: Buffer.from('nope').toString('base64') }
    expect(evaluateApprovalForAction({
      decision: humanApprovalDecisionSchema.parse(forged),
      action: { tenantId: TENANT, ...bindings() },
      asOf: '2030-01-01T00:00:00.000Z',
      consolePublicKeyPem: CONSOLE_PUBLIC_PEM,
    })).toMatchObject({ reasonCode: 'UNSIGNED_OR_FORGED' })
  })
})
