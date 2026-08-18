import { z } from 'zod'

import { PortError, definePort } from '../port-contract.js'

export const OUTREACH_CHANNELS = ['email', 'linkedin', 'whatsapp', 'wecom'] as const
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number]

/**
 * Vendor-neutral refusal reasons.
 *
 * Four providers describe failure in four unrelated vocabularies — an SMTP enhanced status, a
 * Graph API error envelope, a LinkedIn invitation state, a WeCom `errcode`. A Skill must not learn
 * any of them, so everything collapses to this list. `UNKNOWN` is a real member on purpose: an
 * unmapped code is reported as unmapped rather than forced into the nearest-looking bucket.
 */
export const CHANNEL_REFUSAL_CODES = [
  'RECIPIENT_INVALID',
  'RATE_LIMITED',
  'AUTH_FAILED',
  'CONTENT_REJECTED',
  'CHANNEL_UNAVAILABLE',
  'UNKNOWN',
] as const
export type ChannelRefusalCode = (typeof CHANNEL_REFUSAL_CODES)[number]

const requestSchema = z.object({
  channel: z.enum(OUTREACH_CHANNELS),
  accountRef: z.string().min(1).max(256),
  recipientRef: z.string().min(1).max(512),
  contentVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  /**
   * The approved body travels by fingerprint, never by value. The provider module resolves the
   * real content from the content store; a Skill holding only a hash cannot quietly edit approved
   * copy on its way out, which is the one thing this Agent is forbidden from doing.
   */
  renderedBodyFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  subjectFingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  approvalRef: z.object({
    reviewId: z.string().min(1).max(256),
    audienceHash: z.string().min(8).max(128),
    scheduleHash: z.string().min(8).max(128),
  }).strict(),
  idempotencyKey: z.string().min(1).max(128),
}).strict()

export type ChannelSendRequest = z.infer<typeof requestSchema>

const responseSchema = z.object({
  acceptance: z.enum(['accepted', 'refused', 'uncertain']),
  providerAcceptanceId: z.string().min(1).nullable(),
  refusalCode: z.enum(CHANNEL_REFUSAL_CODES).nullable(),
  retryable: z.boolean(),
  /** Recipients the provider named as undeliverable while still accepting the call. */
  unreachableRecipients: z.array(z.string().min(1)).max(1_000),
}).strict().superRefine((value, ctx) => {
  if (value.acceptance !== 'refused' && value.providerAcceptanceId === null) {
    // Reporting sent without an acceptance id is how a send becomes unreconcilable.
    ctx.addIssue({ code: 'custom', path: ['providerAcceptanceId'], message: 'acceptance requires a provider id' })
  }
  if (value.acceptance === 'refused' && value.refusalCode === null) {
    ctx.addIssue({ code: 'custom', path: ['refusalCode'], message: 'a refusal must carry a reason' })
  }
})

export type ChannelSendResult = z.infer<typeof responseSchema>

function fail(): never {
  throw new PortError('PORT_INVALID_RESPONSE', false, 'outreach.send')
}

function accepted(id: string, unreachable: readonly string[] = []): ChannelSendResult {
  return {
    acceptance: unreachable.length > 0 ? 'uncertain' : 'accepted',
    providerAcceptanceId: id,
    refusalCode: null,
    retryable: false,
    unreachableRecipients: [...unreachable],
  }
}

function refused(refusalCode: ChannelRefusalCode, retryable: boolean): ChannelSendResult {
  return { acceptance: 'refused', providerAcceptanceId: null, refusalCode, retryable, unreachableRecipients: [] }
}

/** WeCom returns a single numeric `errcode`; only a handful map to something a Skill can act on. */
const WECOM_REFUSALS: Readonly<Record<number, readonly [ChannelRefusalCode, boolean]>> = {
  40_014: ['AUTH_FAILED', false],
  42_001: ['AUTH_FAILED', true],
  45_009: ['RATE_LIMITED', true],
  45_033: ['RATE_LIMITED', true],
  82_001: ['RECIPIENT_INVALID', false],
  40_008: ['CONTENT_REJECTED', false],
  40_015: ['CONTENT_REJECTED', false],
  60_020: ['CHANNEL_UNAVAILABLE', false],
}

/** WhatsApp Cloud API error codes, from the Graph error envelope. */
const WHATSAPP_REFUSALS: Readonly<Record<number, readonly [ChannelRefusalCode, boolean]>> = {
  131_026: ['RECIPIENT_INVALID', false],
  131_047: ['RECIPIENT_INVALID', false],
  131_051: ['CONTENT_REJECTED', false],
  130_429: ['RATE_LIMITED', true],
  131_048: ['RATE_LIMITED', true],
  190: ['AUTH_FAILED', false],
  131_000: ['CHANNEL_UNAVAILABLE', true],
}

function splitWecomList(value: unknown): string[] {
  if (typeof value !== 'string' || value.trim() === '') return []
  return value.split('|').map((entry) => entry.trim()).filter((entry) => entry.length > 0)
}

function parseWecom(raw: Record<string, unknown>): ChannelSendResult {
  const errcode = raw.errcode
  if (typeof errcode !== 'number') fail()
  if (errcode !== 0) {
    const mapped = WECOM_REFUSALS[errcode]
    // An unmapped code is still a definite refusal — WeCom answered, we simply do not know why.
    return mapped ? refused(mapped[0], mapped[1]) : refused('UNKNOWN', true)
  }
  const msgid = raw.msgid
  if (typeof msgid !== 'string' || msgid.length === 0) fail()
  const unreachable = [
    ...splitWecomList(raw.invaliduser),
    ...splitWecomList(raw.invalidparty),
    ...splitWecomList(raw.invalidtag),
    ...splitWecomList(raw.unlicenseduser),
  ]
  return accepted(msgid, unreachable)
}

function parseWhatsApp(raw: Record<string, unknown>): ChannelSendResult {
  const error = raw.error
  if (error !== undefined && error !== null) {
    if (typeof error !== 'object') fail()
    const code = (error as { code?: unknown }).code
    if (typeof code !== 'number') return refused('UNKNOWN', true)
    const mapped = WHATSAPP_REFUSALS[code]
    return mapped ? refused(mapped[0], mapped[1]) : refused('UNKNOWN', true)
  }
  const messages = raw.messages
  if (!Array.isArray(messages) || messages.length === 0) fail()
  const id = (messages[0] as { id?: unknown }).id
  if (typeof id !== 'string' || id.length === 0) fail()
  return accepted(id)
}

const LINKEDIN_ACCEPTED_STATES = new Set(['PENDING', 'SENT', 'ACCEPTED'])

function parseLinkedIn(raw: Record<string, unknown>): ChannelSendResult {
  const state = raw.state
  const id = raw.id
  if (typeof state === 'string' && !LINKEDIN_ACCEPTED_STATES.has(state)) {
    return state === 'WITHDRAWN' || state === 'EXPIRED'
      ? refused('RECIPIENT_INVALID', false)
      : refused('UNKNOWN', true)
  }
  if (typeof id !== 'string' || !id.startsWith('urn:li:')) fail()
  return accepted(id)
}

/** `nnn` or `nnn n.n.n` at the head of an SMTP reply; 4xx is transient, 5xx is permanent. */
const SMTP_STATUS = /^(\d)(\d\d)(?:\s+(\d)\.\d+\.\d+)?/

function parseEmail(raw: Record<string, unknown>): ChannelSendResult {
  const error = raw.Error ?? raw.error
  if (typeof error === 'string' && error.length > 0) {
    const match = SMTP_STATUS.exec(error.trim())
    if (!match) return refused('UNKNOWN', true)
    const permanent = match[1] === '5'
    if (/mailbox|recipient|user unknown|no such user|5\.1\.[0-9]/i.test(error)) {
      return refused('RECIPIENT_INVALID', !permanent)
    }
    if (/too many|rate|4\.7\.\d/i.test(error)) return refused('RATE_LIMITED', !permanent)
    if (/auth/i.test(error)) return refused('AUTH_FAILED', !permanent)
    return refused(permanent ? 'CONTENT_REJECTED' : 'CHANNEL_UNAVAILABLE', !permanent)
  }
  const id = raw.ID ?? raw.id
  if (typeof id !== 'string' || id.length === 0) fail()
  return accepted(id)
}

const PARSERS: Readonly<Record<OutreachChannel, (raw: Record<string, unknown>) => ChannelSendResult>> = {
  email: parseEmail,
  linkedin: parseLinkedIn,
  whatsapp: parseWhatsApp,
  wecom: parseWecom,
}

/**
 * The only port in the registry whose side effect is `external`, so every call is refused unless
 * the run explicitly opted in. It reports provider acceptance and nothing beyond it: whether a
 * durable job lease was held, and whether a send may be retried under an idempotency key, are the
 * Agent's concerns and are deliberately not modelled here.
 */
export const outreachSendPort = definePort({
  portId: 'outreach.send',
  requestVersion: 'outreach.send/request/1',
  responseVersion: 'outreach.send/response/1',
  requestSchema,
  responseSchema,
  parseResponse: (raw, request) => PARSERS[request.channel](raw),
})
