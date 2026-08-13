import { readFile } from "node:fs/promises"

import type { EmailRecipient } from "./email-service"
import type { RequestActor } from "./request-actor"
import type {
  AcceptedPendingWhatsAppSend,
  AcceptPendingWhatsAppSendInput,
} from "./whatsapp-prisma-repository"

export type ConversationChannel = "email" | "linkedin" | "whatsapp"

export interface PersistedConversationReplyTarget {
  id: string
  channel: ConversationChannel
  channelAccountId: string | null
  externalThreadId: string
  customerHandle: string
  customerName: string
  customerCompany: string
  subject: string
}

export type ConversationReplyAttachment =
  | { filename: string; contentType: string; content: Buffer; size?: number }
  | { filename: string; contentType: string; path: string; size: number }

export interface ConversationReplyRequest {
  subject: string
  body: string
  recipients: EmailRecipient[]
  attachments: ConversationReplyAttachment[]
  idempotencyKey: string
}

export interface ConversationReplyContext {
  actor: RequestActor
  conversation: PersistedConversationReplyTarget
  request: ConversationReplyRequest
}

export interface EmailConversationReplyResult {
  status: "sent"
  channel: "email"
  summary: {
    sent: number
    skipped: number
    failed: number
    duplicate: boolean
  }
}

export interface WhatsAppConversationReplyResult {
  status: "queued" | "processing" | "completed" | "failed" | "manual-review"
  channel: "whatsapp"
  receipt: AcceptedPendingWhatsAppSend
}

export interface EmailManualReviewReplyResult {
  status: "manual-review"
  channel: "email"
  message: string
}

export interface EmailFailedReplyResult {
  status: "failed"
  channel: "email"
  message: string
}

export interface EmailProcessingReplyResult {
  status: "processing"
  channel: "email"
  message: string
}

export type ConversationTransportResult =
  | EmailConversationReplyResult
  | WhatsAppConversationReplyResult
  | EmailManualReviewReplyResult
  | EmailFailedReplyResult
  | EmailProcessingReplyResult
  | { status: "not-found" }
  | { status: "invalid"; message: string }
  | { status: "unavailable"; message: string }
  | { status: "unsupported-channel" }

export interface ConversationTransport {
  readonly channel: ConversationChannel
  reply(context: ConversationReplyContext): Promise<ConversationTransportResult>
}

export class ConversationTransportRegistry {
  readonly #transports: Map<ConversationChannel, ConversationTransport>

  constructor(transports: readonly ConversationTransport[]) {
    this.#transports = new Map()
    for (const transport of transports) {
      if (this.#transports.has(transport.channel)) {
        throw new Error(`Duplicate conversation transport: ${transport.channel}`)
      }
      this.#transports.set(transport.channel, transport)
    }
  }

  async reply(context: ConversationReplyContext): Promise<ConversationTransportResult> {
    const transport = this.#transports.get(context.conversation.channel)
    return transport?.reply(context) ?? { status: "unsupported-channel" }
  }
}

export type EmailConversationReplySender = (
  context: ConversationReplyContext,
) => Promise<EmailConversationReplyResult | EmailManualReviewReplyResult | EmailFailedReplyResult | EmailProcessingReplyResult | { status: "invalid" | "unavailable"; message: string }>

export class EmailConversationTransport implements ConversationTransport {
  readonly channel = "email" as const
  readonly #send: EmailConversationReplySender

  constructor(send: EmailConversationReplySender) {
    this.#send = send
  }

  reply(
    context: ConversationReplyContext,
  ): Promise<EmailConversationReplyResult | EmailManualReviewReplyResult | EmailFailedReplyResult | EmailProcessingReplyResult | { status: "invalid" | "unavailable"; message: string }> {
    return this.#send(context)
  }
}

export interface WhatsAppConversationReplyRepository {
  findOwnedAccount(
    actor: RequestActor,
    accountId: string,
  ): Promise<{ id: string } | null>
  acceptPendingSend(
    input: AcceptPendingWhatsAppSendInput,
  ): Promise<AcceptedPendingWhatsAppSend>
}

export class WhatsAppConversationTransport implements ConversationTransport {
  readonly channel = "whatsapp" as const
  readonly #repository: WhatsAppConversationReplyRepository
  readonly #now: () => Date

  constructor(
    repository: WhatsAppConversationReplyRepository,
    now: () => Date = () => new Date(),
  ) {
    this.#repository = repository
    this.#now = now
  }

  async reply(context: ConversationReplyContext): Promise<ConversationTransportResult> {
    const accountId = context.conversation.channelAccountId
    if (!accountId) return { status: "not-found" }
    const account = await this.#repository.findOwnedAccount(context.actor, accountId)
    if (!account) return { status: "not-found" }
    const acceptedAt = this.#now()
    const attachments = await Promise.all(context.request.attachments.map(async (attachment) => ({
      fileName: attachment.filename,
      mimeType: attachment.contentType,
      content: "content" in attachment ? attachment.content : await readFile(attachment.path),
    })))
    const receipt = await this.#repository.acceptPendingSend({
      accountId: account.id,
      conversationId: context.conversation.id,
      externalChatId: context.conversation.externalThreadId,
      recipientHandle: context.conversation.customerHandle,
      text: context.request.body,
      ...(attachments.length ? { attachments } : {}),
      idempotencyKey: `reply:${context.conversation.id}:${context.request.idempotencyKey}`,
      createdAt: acceptedAt,
      availableAt: acceptedAt,
      maxAttempts: 5,
    })
    return { status: durableReplyStatus(receipt), channel: "whatsapp", receipt }
  }
}

function durableReplyStatus(
  receipt: AcceptedPendingWhatsAppSend,
): WhatsAppConversationReplyResult["status"] {
  if (receipt.messageStatus === "manual-review") return "manual-review"
  if (receipt.jobStatus === "failed" || receipt.messageStatus === "failed") return "failed"
  if (receipt.jobStatus === "completed") return "completed"
  if (receipt.jobStatus === "processing"
    || receipt.messageStatus === "sending"
    || receipt.messageStatus === "provider-accepted") return "processing"
  return "queued"
}
