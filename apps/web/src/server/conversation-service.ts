import {
  ConversationTransportRegistry,
  type ConversationReplyRequest,
  type ConversationTransportResult,
  type PersistedConversationReplyTarget,
} from "./conversation-transport"
import { normalizeEmailAddress } from "../lib/email/email-address"
import { hasInboxReplyRole, type RequestActor } from "./request-actor"

export interface ReplyableConversationRecord extends PersistedConversationReplyTarget {
  leadId?: string | null
  canReply: boolean
}

export interface ConversationReplyRepository {
  findConversation(
    actor: RequestActor,
    conversationId: string,
  ): Promise<ReplyableConversationRecord | null>
}

export type ConversationServiceReplyResult =
  | ConversationTransportResult
  | { status: "forbidden" }
  | { status: "invalid"; code: "conversation_recipient_missing"; message: string }

export class ConversationService {
  readonly #repository: ConversationReplyRepository
  readonly #transports: ConversationTransportRegistry

  constructor(
    repository: ConversationReplyRepository,
    transports: ConversationTransportRegistry,
  ) {
    this.#repository = repository
    this.#transports = transports
  }

  async reply(
    actor: RequestActor,
    conversationId: string,
    request: ConversationReplyRequest,
  ): Promise<ConversationServiceReplyResult> {
    const conversation = await this.#repository.findConversation(actor, conversationId)
    if (!conversation) return { status: "not-found" }
    if (!hasInboxReplyRole(actor) || !conversation.canReply) return { status: "forbidden" }
    if (conversation.channel !== "email") {
      return this.#transports.reply({ actor, conversation, request })
    }
    const email = normalizeEmailAddress(conversation.customerHandle)
    if (!email) {
      return {
        status: "invalid",
        code: "conversation_recipient_missing",
        message: "该会话没有可用邮箱",
      }
    }
    return this.#transports.reply({
      actor,
      conversation,
      request: {
        ...request,
        recipients: [{
          ...(conversation.leadId ? { leadId: conversation.leadId } : {}),
          email,
          fullName: conversation.customerName || email,
          company: conversation.customerCompany || "目标客户",
        }],
      },
    })
  }
}
