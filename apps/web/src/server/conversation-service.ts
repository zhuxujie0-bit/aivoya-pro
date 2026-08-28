import {
  ConversationTransportRegistry,
  type ConversationReplyRequest,
  type ConversationTransportResult,
  type PersistedConversationReplyTarget,
} from "./conversation-transport"
import { hasInboxReplyRole, type RequestActor } from "./request-actor"

export interface ReplyableConversationRecord extends PersistedConversationReplyTarget {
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
    return this.#transports.reply({ actor, conversation, request })
  }
}
