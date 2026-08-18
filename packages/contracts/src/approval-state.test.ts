import { generateKeyPairSync, sign as signBytes } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
  approvalAttachmentsHash,
  approvalContentHash,
  approvalReplyToHash,
  approvalSigningPayload,
  evaluateApprovalForAction,
  humanApprovalDecisionSchema,
  pendingApprovalSchema,
  verifyApprovalSignature,
} from './approval-state.js'

vi.mock('./approval-keychain.js', () => ({
  readApprovalConsolePublicKeyFromKeychain: () => CONSOLE_PUBLIC_PEM,
}))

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
    contentHash: '1'.repeat(64),
    audienceHash: 'a'.repeat(64),
    scheduleHash: 'b'.repeat(64),
    channel: 'email',
    senderAccountId: 'sales-outbound-01',
    replyToHash: '2'.repeat(64),
    attachmentsHash: '3'.repeat(64),
    renderingFingerprint: '4'.repeat(64),
    idempotencyKey: 'send-2026-08-17-batch-3',
    whatIsBeingSent: 'First contact email to 12 buyers in the cement filtration segment.',
    recipientCount: 12,
    checksSummary: '18 of 18 pre-send checks current, none blocking.',
    senderAddress: 'sales@yuanhe.example',
    requestedAt: '2026-08-17T09:00:00.000Z',
    requestedBy: 'shouheng/request-send-approval',
    ...overrides,
  }
}

function pending(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const summary = {
    whatIsBeingSent: 'First contact email to 12 buyers in the cement filtration segment.',
    recipientCount: 12,
    checksSummary: '18 of 18 pre-send checks current, none blocking.',
    content: {
      subject: 'Cartridge filters rated for cement kiln dust',
      body: 'We supply dust collector cartridges tested to 220 g/Nm3 inlet loading.',
    },
    attachments: [{ name: 'third-party-test-report.pdf', contentHash: '5'.repeat(64) }],
    senderAddress: 'sales@yuanhe.example',
    replyToAddress: 'sales@yuanhe.example',
  }
  return {
    schemaVersion: 'pending-approval/v1',
    reviewId: 'review-1',
    tenantId: TENANT,
    requestedAt: '2026-08-17T09:00:00.000Z',
    requestedBy: 'shouheng/request-send-approval',
    ...bindings({
      contentHash: approvalContentHash(summary.content),
      replyToHash: approvalReplyToHash(summary.replyToAddress),
      attachmentsHash: approvalAttachmentsHash(summary.attachments),
    }),
    summary,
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
    expect(humanApprovalDecisionSchema.safeParse(decision({ approvedBy: 'shouheng／request-send-approval' })).success).toBe(false)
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
  it('does not apply before the approval was actually given', () => {
    expect(evaluate({ asOf: '2026-08-17T09:59:59.999Z' })).toMatchObject({
      applicable: false,
      reasonCode: 'NOT_YET_VALID',
    })
  })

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
    })).toMatchObject({ applicable: false, reasonCode: 'UNSIGNED_OR_FORGED' })
  })

  it('refuses one signed by a different console', () => {
    const elsewhere = signedBy(OTHER_CONSOLE.privateKey, unsignedDecision())
    expect(evaluateApprovalForAction({
      decision: humanApprovalDecisionSchema.parse(elsewhere),
      action: { tenantId: TENANT, ...bindings() },
      asOf: NOW,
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
    })).toMatchObject({ reasonCode: 'UNSIGNED_OR_FORGED' })
  })

  it('rechecks the human identity after signature verification when a caller bypasses schema parsing', () => {
    const agentSigned = signedBy(CONSOLE.privateKey, unsignedDecision({
      approvedBy: 'shouheng/request-send-approval',
    }))
    expect(evaluateApprovalForAction({
      decision: agentSigned as never,
      action: { tenantId: TENANT, ...bindings() },
      asOf: NOW,
    })).toMatchObject({ applicable: false, reasonCode: 'UNSIGNED_OR_FORGED' })
  })
})

describe('everything that decides what actually arrives is bound', () => {
  // A review found four things that change the message and left the approval untouched. Each is
  // now its own refusal, so a reader is told which one moved rather than being told "content".
  const moved: [string, Record<string, unknown>, string][] = [
    ['the sending account', { senderAccountId: 'marketing-blast-09' }, 'SENDER_CHANGED'],
    ['where replies land', { replyToHash: '9'.repeat(64) }, 'REPLY_TO_CHANGED'],
    ['the attachments', { attachmentsHash: '9'.repeat(64) }, 'ATTACHMENTS_CHANGED'],
    ['the template or renderer', { renderingFingerprint: '9'.repeat(64) }, 'RENDERING_CHANGED'],
  ]

  for (const [what, action, reasonCode] of moved) {
    it(`stops applying when ${what} changed`, () => {
      expect(evaluate({ action })).toMatchObject({ applicable: false, reasonCode })
    })
  }

  it('notices content changing even when its version label did not', () => {
    // The label was the only thing bound before, and a label can go stale against its own text.
    expect(evaluate({ action: { contentHash: '9'.repeat(64) } })).toMatchObject({
      applicable: false,
      reasonCode: 'CONTENT_CHANGED',
    })
  })

  it('puts the message itself in front of the person, not a description of it', () => {
    // The person was reading Agent-written prose while the approval bound hashes they could not
    // check. A summary that lied got a genuine yes and every binding still matched.
    const shape = pendingApprovalSchema.parse(pending())
    expect(shape.summary.content.body).toContain('220 g/Nm3')
    const described = pending() as { summary: Record<string, unknown> }
    delete described.summary.content
    expect(pendingApprovalSchema.safeParse(described).success).toBe(false)
  })

  it('refuses every decision-relevant display field when it disagrees with its binding', () => {
    expect(pendingApprovalSchema.safeParse(pending()).success).toBe(true)

    const lies: [string, unknown][] = [
      ['senderAddress', 'ceo@yuanhe.example'],
      ['recipientCount', 1_200],
      ['whatIsBeingSent', 'A harmless account update'],
      ['checksSummary', 'No checks are blocking'],
    ]
    for (const [field, lie] of lies) {
      const request = structuredClone(pending()) as { summary: Record<string, unknown> }
      request.summary[field] = lie
      expect(pendingApprovalSchema.safeParse(request).success, field).toBe(false)
    }
  })

  const movedDisplayBinding: [string, Record<string, unknown>, string][] = [
    ['the displayed sender address', { senderAddress: 'ceo@yuanhe.example' }, 'SENDER_CHANGED'],
    ['the displayed recipient count', { recipientCount: 1_200 }, 'AUDIENCE_CHANGED'],
    ['what is being sent', { whatIsBeingSent: 'A harmless account update' }, 'REVIEW_SUMMARY_CHANGED'],
    ['the checks summary', { checksSummary: 'No checks are blocking' }, 'REVIEW_SUMMARY_CHANGED'],
    ['when the approval was requested', { requestedAt: '2026-08-17T09:30:00.000Z' }, 'REVIEW_CONTEXT_CHANGED'],
    ['who requested approval', { requestedBy: 'other/request-send-approval' }, 'REVIEW_CONTEXT_CHANGED'],
  ]

  for (const [what, action, reasonCode] of movedDisplayBinding) {
    it(`stops applying when ${what} changed`, () => {
      expect(evaluate({ action })).toMatchObject({ applicable: false, reasonCode })
    })
  }

  it('refuses to display content whose rendered characters do not match contentHash', () => {
    expect(pendingApprovalSchema.safeParse(pending({ contentHash: '9'.repeat(64) }))).toMatchObject({
      success: false,
    })
  })

  it('binds the subject as part of the exact rendered content', () => {
    const request = pending() as { summary: { content: { subject: string } } }
    request.summary.content.subject = 'A different subject'
    expect(pendingApprovalSchema.safeParse(request).success).toBe(false)
  })

  it('refuses bodies that the console would have to truncate', () => {
    const request = pending() as { summary: { content: { body: string } } }
    request.summary.content.body = 'x'.repeat(4_001)
    request.contentHash = approvalContentHash(request.summary.content)
    expect(pendingApprovalSchema.safeParse(request).success).toBe(false)
  })

  it('refuses terminal control sequences before anything is rendered', () => {
    const request = pending() as { summary: { content: { body: string } } }
    request.summary.content.body = 'safe\u001b[2Jforged screen'
    request.contentHash = approvalContentHash(request.summary.content)
    expect(pendingApprovalSchema.safeParse(request).success).toBe(false)
  })

  it('refuses terminal control sequences in displayed identifier fields', () => {
    expect(pendingApprovalSchema.safeParse(pending({ requestedBy: 'agent\u001b[2J' })).success).toBe(false)
  })

  it('uses separate canonical digests for replies and attachment bytes', () => {
    const sameText = 'sales@yuanhe.example'
    const attachmentDigest = approvalAttachmentsHash([{ name: sameText, contentHash: '5'.repeat(64) }])
    expect(approvalReplyToHash(sameText)).not.toBe(attachmentDigest)
    expect(approvalAttachmentsHash([{ name: sameText, contentHash: '6'.repeat(64) }])).not.toBe(attachmentDigest)
  })
})
