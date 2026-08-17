import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'

import { z } from 'zod'

import { readApprovalConsolePublicKeyFromKeychain } from './approval-keychain.js'

/**
 * The approval state source: what an Agent may ask, what only a person may answer, and whether a
 * given answer still covers the send in front of us.
 *
 * The approval credential's shape already existed. What did not exist was anywhere to keep one, any
 * way to read one back, and any place for a person to make the decision — so the approval chain was
 * a form nobody filled in. Three things follow from that and are enforced here.
 *
 * An Agent may ask and may not answer. The request shape has no field a decision could occupy, so
 * an Agent cannot approve its own send even by accident.
 *
 * An approval covers exactly what the person was shown. It is bound to the content, the audience,
 * the send time, the channel and the specific send. Change any of them and the approval stops
 * applying by itself, which is the revocation that was missing: an approval granted for one draft
 * used to stay valid while the draft was rewritten underneath it.
 *
 * An approval belongs to one account. The credential had no account field at all, so an approval
 * could not be scoped to anyone.
 */

function hasTerminalControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code <= 8 || (code >= 11 && code <= 31) || (code >= 127 && code <= 159)
      || (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e)
      || (code >= 0x2066 && code <= 0x2069)) return true
  }
  return false
}

const identifierSchema = z.string().trim().min(1).max(256).refine(
  (value) => !hasTerminalControl(value),
  { message: 'must not contain terminal control characters' },
)

/**
 * An identifier that is safe to build a filename from.
 *
 * The review supplied a pending request whose review id was `../../../tmp/whatever`. A person then
 * approved it in the ordinary way, and the console wrote the decision outside the queue entirely
 * while the request still showed as waiting. Two things allowed that; this is one of them, and the
 * console no longer building paths out of caller text is the other. Both, because either alone
 * would leave the trap for the next person to build a path from an id.
 */
const safeIdentifierSchema = identifierSchema
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'must start alphanumeric and contain only letters, digits, dot, dash or underscore')
  .refine((value) => !value.includes('..'), { message: 'must not contain a parent-directory segment' })
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'must be a lowercase SHA-256 hex digest')
const dateTimeSchema = z.string().datetime()
const displayText = (maximum: number) => z.string().trim().min(1).max(maximum).refine(
  (value) => !hasTerminalControl(value),
  { message: 'must not contain terminal control characters' },
)
const whatIsBeingSentSchema = displayText(2_000)
const recipientCountSchema = z.number().int().min(0).max(1_000_000)
const checksSummarySchema = displayText(2_000)
const senderAddressSchema = displayText(512)

export interface ApprovalAttachmentSummary {
  name: string
  contentHash: string
}

export function renderedApprovalContent(content: { subject?: string | undefined; body: string }): string {
  return content.subject ? `主题：${content.subject}\n${content.body}` : content.body
}

export function approvalContentHash(content: { subject?: string | undefined; body: string }): string {
  return createHash('sha256').update(renderedApprovalContent(content), 'utf8').digest('hex')
}

export function approvalReplyToHash(replyToAddress: string): string {
  return createHash('sha256').update(`aivoya:approval:reply-to:v1\0${replyToAddress}`, 'utf8').digest('hex')
}

export function approvalAttachmentsHash(attachments: ApprovalAttachmentSummary[]): string {
  const canonical = attachments.map(({ name, contentHash }) => ({ contentHash, name }))
  return createHash('sha256')
    .update(`aivoya:approval:attachments:v1\0${JSON.stringify(canonical)}`, 'utf8')
    .digest('hex')
}

/**
 * Everything the approval is pinned to. A change in any of these is a different send.
 *
 * A review found the first version bound five things and left out four that decide what actually
 * arrives: the attachments, which account it is sent from, where a reply goes, and how it is
 * rendered. Swapping any of them left the approval untouched and applicable. It also pointed out
 * that the content was bound by a version *label* — an arbitrary string — so content could change
 * without the label changing and nothing would notice.
 */
const actionBindingShape = {
  /** A human-readable label for the content. Bound, but not what proves the content. */
  contentVersion: identifierSchema,
  /** The content itself. A label can go stale against its own text; a digest cannot. */
  contentHash: sha256Schema,
  audienceHash: sha256Schema,
  scheduleHash: sha256Schema,
  channel: identifierSchema,
  /** Which account it goes out from. `channel` only says email or whatsapp, never whose. */
  senderAccountId: identifierSchema,
  /** Where a reply lands. Changing it redirects the conversation without touching the message. */
  replyToHash: sha256Schema,
  /** What travels with it. */
  attachmentsHash: sha256Schema,
  /** Template and renderer. The same words rendered differently are not the same message. */
  renderingFingerprint: sha256Schema,
  idempotencyKey: identifierSchema,
  /** Decision-relevant words and counts shown by the console, bound exactly as displayed. */
  whatIsBeingSent: whatIsBeingSentSchema,
  recipientCount: recipientCountSchema,
  checksSummary: checksSummarySchema,
  senderAddress: senderAddressSchema,
} as const

const reviewContextBindingShape = {
  requestedAt: dateTimeSchema,
  /** The Skill that asked. Recorded so the ask is attributable, never so it can answer. */
  requestedBy: identifierSchema,
} as const

/**
 * What a person needs on screen to decide.
 *
 * `content` is the message itself, not a description of it. A review pointed out that the person was
 * reading Agent-written prose while the approval bound hashes they could not check — so a summary
 * that lied got a genuine yes, and every binding still matched. Whoever builds the request must put
 * the real text here, and `contentHash` in the binding is the digest of it, which is what ties the
 * decision to the words that were actually read.
 */
export const pendingApprovalSummarySchema = z.object({
  whatIsBeingSent: whatIsBeingSentSchema,
  recipientCount: recipientCountSchema,
  checksSummary: checksSummarySchema,
  content: z.object({
    subject: displayText(2_000).optional(),
    body: displayText(4_000),
  }).strict(),
  attachments: z.array(z.object({
    name: displayText(512),
    contentHash: sha256Schema,
  }).strict()).max(100),
  senderAddress: senderAddressSchema,
  replyToAddress: displayText(512),
}).strict()

export const pendingApprovalSchema = z.object({
  schemaVersion: z.literal('pending-approval/v1'),
  reviewId: safeIdentifierSchema,
  tenantId: z.string().uuid(),
  ...reviewContextBindingShape,
  ...actionBindingShape,
  summary: pendingApprovalSummarySchema,
}).strict().superRefine((value, context) => {
  if (value.contentHash !== approvalContentHash(value.summary.content)) {
    context.addIssue({
      code: 'custom',
      path: ['summary', 'content'],
      message: '这条记录的正文与它声称的 contentHash 不一致',
    })
  }
  if (value.replyToHash !== approvalReplyToHash(value.summary.replyToAddress)) {
    context.addIssue({ code: 'custom', path: ['summary', 'replyToAddress'], message: 'does not match replyToHash' })
  }
  if (value.attachmentsHash !== approvalAttachmentsHash(value.summary.attachments)) {
    context.addIssue({ code: 'custom', path: ['summary', 'attachments'], message: 'does not match attachmentsHash' })
  }
  for (const field of ['whatIsBeingSent', 'recipientCount', 'checksSummary', 'senderAddress'] as const) {
    if (value[field] !== value.summary[field]) {
      context.addIssue({ code: 'custom', path: ['summary', field], message: `does not match bound ${field}` })
    }
  }
})

export type PendingApproval = z.infer<typeof pendingApprovalSchema>

/**
 * Who signed. What has to be excluded is a Skill signing for itself, so that is what is checked: an
 * Agent identity is written `<agent>/<skill>` and is refused here.
 *
 * It is deliberately not required to be an account UUID. There is no account system to draw one
 * from yet, and demanding one turns the first real use into a rejected record — which is exactly
 * what happened the first time a person used this: they typed a label they recognised, the console
 * wrote it, and the contract refused the result with nothing on screen to say so.
 * Tighten this to a real account identity when there is one to tighten it to.
 */
const humanSignatureSchema = z.string().trim().min(2).max(256).refine(
  (value) => !value.normalize('NFKC').includes('/'),
  { message: 'an approval must be signed by a person, not by a Skill' },
)

/** A person's answer. */
export const humanApprovalDecisionSchema = z.object({
  schemaVersion: z.literal('human-approval-decision/v1'),
  reviewId: safeIdentifierSchema,
  tenantId: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  approvedBy: humanSignatureSchema,
  approvedAt: dateTimeSchema,
  expiresAt: dateTimeSchema,
  revokedAt: dateTimeSchema.optional(),
  reason: z.string().trim().min(1).max(4_000).optional(),
  /**
   * Proof that the console produced this, not something else with write access to the queue.
   *
   * A cross-family review dropped a hand-written decision into the directory: the shape parsed, the
   * applicability check said yes, and the console itself reported the request as decided. Nothing
   * about "only a person may send" was being enforced at the accepting end — it rested on the
   * discipline that no Agent code writes decisions, and discipline stops no process that can write
   * a file. The signature is what turns that discipline into something checkable.
   */
  signature: z.string().trim().min(1).max(1_000),
  ...reviewContextBindingShape,
  ...actionBindingShape,
}).strict().superRefine((value, context) => {
  if (Date.parse(value.expiresAt) <= Date.parse(value.approvedAt)) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'an approval window must have width' })
  }
  if (value.decision === 'rejected' && !value.reason) {
    // A rejection with no reason leaves the next draft nothing to answer.
    context.addIssue({ code: 'custom', path: ['reason'], message: 'a rejection must say why' })
  }
  if (value.revokedAt && Date.parse(value.revokedAt) < Date.parse(value.approvedAt)) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'an approval cannot be revoked before it was given' })
  }
})

export type HumanApprovalDecision = z.infer<typeof humanApprovalDecisionSchema>

/**
 * The bytes a decision is signed over: everything except the signature itself, in a stable order.
 * Changing any of them after signing invalidates the proof, which is the point — a decision that
 * could be edited after approval would be no better than one that was never signed.
 */
export function approvalSigningPayload(decision: Omit<HumanApprovalDecision, 'signature'>): string {
  const ordered: Record<string, unknown> = {}
  for (const key of Object.keys(decision).sort()) {
    ordered[key] = (decision as Record<string, unknown>)[key]
  }
  return JSON.stringify(ordered)
}

/** Whether this decision really came from the holder of the console's key. */
export function verifyApprovalSignature(
  decision: HumanApprovalDecision,
  consolePublicKeyPem: string,
): boolean {
  const { signature, ...content } = decision
  try {
    return verifySignature(
      null,
      Buffer.from(approvalSigningPayload(content), 'utf8'),
      createPublicKey(consolePublicKeyPem),
      Buffer.from(signature, 'base64'),
    )
  } catch {
    return false
  }
}

export const approvalInapplicableReasonSchema = z.enum([
  'UNSIGNED_OR_FORGED',
  'NOT_APPROVED',
  'REVOKED',
  'EXPIRED',
  'NOT_YET_VALID',
  'WRONG_TENANT',
  'CONTENT_CHANGED',
  'AUDIENCE_CHANGED',
  'SCHEDULE_CHANGED',
  'CHANNEL_CHANGED',
  'SENDER_CHANGED',
  'REPLY_TO_CHANGED',
  'ATTACHMENTS_CHANGED',
  'RENDERING_CHANGED',
  'IDEMPOTENCY_MISMATCH',
  'REVIEW_SUMMARY_CHANGED',
  'REVIEW_CONTEXT_CHANGED',
])

export type ApprovalInapplicableReason = z.infer<typeof approvalInapplicableReasonSchema>

export interface ApprovalApplicability {
  applicable: boolean
  reasonCode?: ApprovalInapplicableReason
  detail?: string
}

export interface EvaluateApprovalInput {
  decision: HumanApprovalDecision
  action: {
    tenantId: string
    contentVersion: string
    contentHash: string
    audienceHash: string
    scheduleHash: string
    channel: string
    senderAccountId: string
    replyToHash: string
    attachmentsHash: string
    renderingFingerprint: string
    idempotencyKey: string
    whatIsBeingSent: string
    recipientCount: number
    checksSummary: string
    senderAddress: string
    requestedAt: string
    requestedBy: string
  }
  asOf: string
}

/** Whether this answer still covers this send, at this moment. */
export function evaluateApprovalForAction(input: EvaluateApprovalInput): ApprovalApplicability {
  const { decision, action } = input
  const at = Date.parse(input.asOf)
  if (Number.isNaN(at)) throw new TypeError('asOf must be a parsable timestamp')

  // Origin before anything else. Everything below this line reasons about what a person decided, so
  // establishing that a person decided it comes first.
  const consolePublicKeyPem = readApprovalConsolePublicKeyFromKeychain()
  if (!consolePublicKeyPem || !verifyApprovalSignature(decision, consolePublicKeyPem)) {
    return {
      applicable: false,
      reasonCode: 'UNSIGNED_OR_FORGED',
      detail: 'This decision does not carry a valid signature from the approval console.',
    }
  }

  // Keep the signature check first. Once origin is established, still refuse an Agent-shaped
  // identity even if a caller bypassed the Zod parser before reaching this function.
  const identity = humanSignatureSchema.safeParse(decision.approvedBy)
  if (!identity.success) {
    return {
      applicable: false,
      reasonCode: 'UNSIGNED_OR_FORGED',
      detail: 'The signed decision does not identify a permitted human approver.',
    }
  }

  if (decision.tenantId !== action.tenantId) {
    return { applicable: false, reasonCode: 'WRONG_TENANT', detail: 'The approval was given in a different account.' }
  }
  if (decision.decision !== 'approved') {
    return { applicable: false, reasonCode: 'NOT_APPROVED', detail: 'This send was rejected.' }
  }
  if (decision.revokedAt && at >= Date.parse(decision.revokedAt)) {
    return { applicable: false, reasonCode: 'REVOKED', detail: `The approval was taken back at ${decision.revokedAt}.` }
  }
  if (at < Date.parse(decision.approvedAt)) {
    return { applicable: false, reasonCode: 'NOT_YET_VALID', detail: `The approval starts at ${decision.approvedAt}.` }
  }
  if (at >= Date.parse(decision.expiresAt)) {
    return { applicable: false, reasonCode: 'EXPIRED', detail: `The approval ran to ${decision.expiresAt}.` }
  }

  // Each of these is a thing the person read before saying yes. If it moved, they did not see it.
  if (decision.contentHash !== action.contentHash || decision.contentVersion !== action.contentVersion) {
    return { applicable: false, reasonCode: 'CONTENT_CHANGED', detail: 'The content has changed since it was approved.' }
  }
  if (decision.audienceHash !== action.audienceHash) {
    return { applicable: false, reasonCode: 'AUDIENCE_CHANGED', detail: 'The recipients have changed since approval.' }
  }
  if (decision.scheduleHash !== action.scheduleHash) {
    return { applicable: false, reasonCode: 'SCHEDULE_CHANGED', detail: 'The send time has changed since approval.' }
  }
  if (decision.channel !== action.channel) {
    return { applicable: false, reasonCode: 'CHANNEL_CHANGED', detail: `Approved for ${decision.channel}, not ${action.channel}.` }
  }
  if (decision.senderAccountId !== action.senderAccountId) {
    return { applicable: false, reasonCode: 'SENDER_CHANGED', detail: 'It would go out from a different account than the one approved.' }
  }
  if (decision.replyToHash !== action.replyToHash) {
    return { applicable: false, reasonCode: 'REPLY_TO_CHANGED', detail: 'Replies would land somewhere other than what was approved.' }
  }
  if (decision.attachmentsHash !== action.attachmentsHash) {
    return { applicable: false, reasonCode: 'ATTACHMENTS_CHANGED', detail: 'The attachments have changed since approval.' }
  }
  if (decision.renderingFingerprint !== action.renderingFingerprint) {
    return { applicable: false, reasonCode: 'RENDERING_CHANGED', detail: 'The template or renderer has changed since approval.' }
  }
  if (decision.idempotencyKey !== action.idempotencyKey) {
    return { applicable: false, reasonCode: 'IDEMPOTENCY_MISMATCH', detail: 'This is not the send the approval was given for.' }
  }
  if (decision.senderAddress !== action.senderAddress) {
    return { applicable: false, reasonCode: 'SENDER_CHANGED', detail: 'The displayed sender address has changed since approval.' }
  }
  if (decision.recipientCount !== action.recipientCount) {
    return { applicable: false, reasonCode: 'AUDIENCE_CHANGED', detail: 'The displayed recipient count has changed since approval.' }
  }
  if (decision.whatIsBeingSent !== action.whatIsBeingSent || decision.checksSummary !== action.checksSummary) {
    return { applicable: false, reasonCode: 'REVIEW_SUMMARY_CHANGED', detail: 'Decision-relevant review text has changed since approval.' }
  }
  if (decision.requestedAt !== action.requestedAt || decision.requestedBy !== action.requestedBy) {
    return { applicable: false, reasonCode: 'REVIEW_CONTEXT_CHANGED', detail: 'The approval request context has changed since approval.' }
  }

  return { applicable: true }
}
