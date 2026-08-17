import { isIP } from 'node:net'

import {
  FEISHU_SEND_TRANSITION_PROPOSAL_SCHEMA_VERSION,
  computeAgentCanonicalFingerprint,
  type FeishuLifecycleKernelResult,
  type FeishuSendTransitionProposal,
} from '@aivoya/contracts'

import { sanitizeFeishuKernelFailure } from './feishu-send-lifecycle.js'

/**
 * The kernel in ./feishu-send-lifecycle.ts only ever sees fingerprints; it never sees a
 * recipient or a body. So a fingerprint alone cannot say which plaintext it authorised.
 * This module closes that gap by declaring how the two fingerprints the snapshot already
 * carries are derived from the plaintext, and refusing to hand a message to a socket
 * unless both recompute to what the snapshot says.
 *
 * That derivation is introduced here. Nothing upstream of this file defines what
 * contentFingerprint or audienceFingerprint hash over -- the contract types them as
 * opaque sha256. Any producer that wants its plaintext to survive this gate has to adopt
 * the same two functions.
 */
export const SMTP_OUTBOUND_BINDING_SCHEMA_VERSION = 'feishu-smtp-outbound-binding/v1' as const

export interface SmtpOutboundSettings {
  readonly host: string
  readonly port: number
  readonly secure: boolean
}

export interface SmtpOutboundMessage {
  readonly from: string
  readonly to: string
  readonly subject: string
  readonly text: string
}

export interface SmtpSendReceipt {
  readonly messageId: string
  readonly accepted: readonly string[]
  readonly rejected: readonly string[]
}

/** The one seam that touches a socket. Swapped for a stub in unit tests. */
export interface SmtpOutboundTransport {
  send(settings: SmtpOutboundSettings, message: SmtpOutboundMessage): Promise<SmtpSendReceipt>
}

export interface SmtpOutboundResult {
  readonly status: 'delivered' | 'refused' | 'failed'
  readonly reasonCode: string
  readonly notAuthorization: true
  readonly lifecycleId?: string
  readonly attemptId?: string
  readonly providerMessageId?: string
  readonly acceptanceFingerprint?: string
  readonly error?: { readonly code: string; readonly message: string; readonly retryable: false }
}

export interface SmtpOutboundRequest {
  readonly result: FeishuLifecycleKernelResult
  readonly message: SmtpOutboundMessage
  readonly settings: SmtpOutboundSettings
}

type SendGate =
  | { readonly ok: true; readonly proposal: FeishuSendTransitionProposal }
  | { readonly ok: false; readonly reasonCode: string; readonly detail: string }

/**
 * Names that resolve to this machine and nowhere else. A host counts as loopback only if
 * it is one of these literals or parses as a loopback IP -- never by prefix, so
 * 127.0.0.1.example.com and localhost.example.com stay ordinary external names.
 */
const LOOPBACK_HOSTNAMES = new Set(['localhost', 'ip6-localhost', 'ip6-loopback'])

export function isLoopbackSmtpHost(host: string): boolean {
  const trimmed = host.trim().toLowerCase()
  const literal = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed
  if (literal === '') return false
  if (LOOPBACK_HOSTNAMES.has(literal)) return true
  const version = isIP(literal)
  if (version === 4) return literal.startsWith('127.')
  if (version === 6) return literal === '::1'
  return false
}

export function computeSmtpContentFingerprint(message: Pick<SmtpOutboundMessage, 'subject' | 'text'>): string {
  return computeAgentCanonicalFingerprint({
    schemaVersion: SMTP_OUTBOUND_BINDING_SCHEMA_VERSION,
    binding: 'content',
    subject: message.subject,
    text: message.text,
  })
}

export function computeSmtpAudienceFingerprint(message: Pick<SmtpOutboundMessage, 'from' | 'to'>): string {
  return computeAgentCanonicalFingerprint({
    schemaVersion: SMTP_OUTBOUND_BINDING_SCHEMA_VERSION,
    binding: 'audience',
    from: message.from.trim().toLowerCase(),
    to: message.to.trim().toLowerCase(),
  })
}

function refused(reasonCode: string, detail: string): SmtpOutboundResult {
  return {
    status: 'refused',
    reasonCode,
    notAuthorization: true,
    error: { code: reasonCode, message: sanitizeFeishuKernelFailure(detail), retryable: false },
  }
}

function failed(reasonCode: string, error: unknown): SmtpOutboundResult {
  return {
    status: 'failed',
    reasonCode,
    notAuthorization: true,
    error: { code: reasonCode, message: sanitizeFeishuKernelFailure(error), retryable: false },
  }
}

/**
 * A kernel result is only sendable when it completed, carries a send-transition proposal,
 * and that proposal puts the lifecycle in CALL_STARTED -- the one state that means "the
 * provider call is happening now". The reducer already refuses anything whose
 * approvalState is not CURRENT_CLEAR, so reaching CALL_STARTED implies a current approval.
 */
export function approvedSendProposal(result: FeishuLifecycleKernelResult): SendGate {
  if (result.status !== 'completed') {
    return {
      ok: false,
      reasonCode: 'lifecycle_not_completed',
      detail: 'Kernel returned ' + result.status + ' for ' + result.reasonCode + '.',
    }
  }
  const proposal = result.proposal
  if (!proposal || proposal.schemaVersion !== FEISHU_SEND_TRANSITION_PROPOSAL_SCHEMA_VERSION) {
    return {
      ok: false,
      reasonCode: 'send_proposal_missing',
      detail: 'Kernel result carries no send-transition proposal.',
    }
  }
  if (proposal.snapshot.channel !== 'email') {
    return {
      ok: false,
      reasonCode: 'channel_not_email',
      detail: 'Lifecycle channel is ' + proposal.snapshot.channel + ', not email.',
    }
  }
  if (proposal.snapshot.state !== 'CALL_STARTED') {
    return {
      ok: false,
      reasonCode: 'lifecycle_state_not_sendable',
      detail: 'Lifecycle state is ' + proposal.snapshot.state + ', not CALL_STARTED.',
    }
  }
  return { ok: true, proposal }
}

/**
 * Every outcome -- refusal, provider rejection, socket failure -- comes back as a value
 * carrying a reasonCode. Nothing here throws.
 */
export async function deliverApprovedSend(
  request: SmtpOutboundRequest,
  transport: SmtpOutboundTransport = nodemailerSmtpTransport,
): Promise<SmtpOutboundResult> {
  try {
    const { settings, message, result } = request

    // First, before anything can reach a socket: refuse any host that is not this machine.
    if (!isLoopbackSmtpHost(settings.host)) {
      return refused(
        'smtp_host_not_loopback',
        'SMTP host ' + settings.host + ' is not a loopback address; outbound mail is confined to this machine.',
      )
    }
    if (!Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65_535) {
      return refused('smtp_port_invalid', 'SMTP port ' + String(settings.port) + ' is not a usable port number.')
    }

    const gate = approvedSendProposal(result)
    if (!gate.ok) return refused(gate.reasonCode, gate.detail)
    const { snapshot } = gate.proposal

    if (message.from.trim() === '' || message.to.trim() === '' || message.subject.trim() === '') {
      return refused('message_incomplete', 'Message needs a from address, a to address, and a subject.')
    }
    if (snapshot.contentFingerprint !== computeSmtpContentFingerprint(message)) {
      return refused('content_binding_mismatch', 'Message body does not recompute to the approved content fingerprint.')
    }
    if (snapshot.audienceFingerprint !== computeSmtpAudienceFingerprint(message)) {
      return refused('audience_binding_mismatch', 'Message addresses do not recompute to the approved audience fingerprint.')
    }

    const receipt = await transport.send(settings, message)
    if (receipt.rejected.length > 0) {
      return failed('smtp_recipients_rejected', new Error('Provider rejected ' + String(receipt.rejected.length) + ' recipient(s).'))
    }
    if (receipt.accepted.length === 0) {
      return failed('smtp_no_accepted_recipient', new Error('Provider accepted no recipients.'))
    }

    return {
      status: 'delivered',
      reasonCode: 'provider_accepted',
      notAuthorization: true,
      lifecycleId: snapshot.lifecycleId,
      ...(snapshot.lastAttempt ? { attemptId: snapshot.lastAttempt.attemptId } : {}),
      providerMessageId: receipt.messageId,
      acceptanceFingerprint: computeAgentCanonicalFingerprint({
        schemaVersion: SMTP_OUTBOUND_BINDING_SCHEMA_VERSION,
        binding: 'acceptance',
        lifecycleId: snapshot.lifecycleId,
        attemptId: snapshot.lastAttempt?.attemptId ?? '',
        providerMessageId: receipt.messageId,
        accepted: [...receipt.accepted].sort(),
      }),
    }
  } catch (error) {
    return failed('smtp_delivery_failed', error)
  }
}

function addressList(values: readonly unknown[] | undefined): string[] {
  return (values ?? []).map((value) => {
    if (typeof value === 'string') return value
    if (value && typeof value === 'object' && 'address' in value) return String((value as { address: unknown }).address)
    return String(value)
  })
}

/**
 * Loaded on demand so that importing this package for its reducers does not pull a mail
 * client into the process.
 */
export const nodemailerSmtpTransport: SmtpOutboundTransport = {
  async send(settings, message) {
    const { default: nodemailer } = await import('nodemailer')
    const transporter = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      connectionTimeout: 12_000,
      greetingTimeout: 12_000,
      socketTimeout: 20_000,
    })
    try {
      const info = await transporter.sendMail({
        from: message.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
      })
      return {
        messageId: String(info.messageId ?? ''),
        accepted: addressList(info.accepted),
        rejected: addressList(info.rejected),
      }
    } finally {
      transporter.close()
    }
  },
}
