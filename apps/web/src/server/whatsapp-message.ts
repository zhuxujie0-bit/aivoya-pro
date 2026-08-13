import {
  classifyAndDraftInbound,
  type InboundAiEnv,
  type InboundAiResult,
} from "./inbound-email-ai"
import { generateConversationDraft } from "./inbound-email-draft"
import type { ConversationDraftRepository } from "./inbound-email-prisma-repository"
import type { RequestActor } from "./request-actor"
import { MAX_ATTACHMENT_BYTES, sanitizeAttachmentName } from "../lib/email/attachment-rules"
import type { WhatsAppAcknowledgementStatus, WhatsAppPayload } from "./whatsapp-types"

export interface NormalizedInboundWhatsAppMedia {
  fileName: string
  mimeType: string
  data: string
}

export interface NormalizedInboundWhatsAppMessage {
  providerMessageId: string
  externalChatId: string
  senderHandle: string
  senderName?: string
  text: string
  media?: NormalizedInboundWhatsAppMedia
  occurredAt: Date
}

export interface ConversationEvidenceDraftService {
  createDraft(input: {
    actor: RequestActor
    conversationId: string
  }): ReturnType<typeof generateConversationDraft>
}

export function normalizeInboundWhatsAppMessage(
  payload: WhatsAppPayload,
): NormalizedInboundWhatsAppMessage | null {
  if (payload.fromMe === true) return null
  const chatId = stringValue(payload.chatId)
  if (!isOneToOneChat(chatId)) return null
  const externalChatId = internationalHandle(chatId)
  const senderHandle = internationalHandle(stringValue(payload.senderHandle) || chatId)
  if (!externalChatId || !senderHandle) return null

  const providerMessageId = stringValue(payload.providerMessageId).trim()
  const occurredAt = dateValue(payload.occurredAt)
  if (!providerMessageId || !occurredAt) return null

  const hasMedia = payload.hasMedia === true
  const messageType = stringValue(payload.messageType).trim().toLowerCase()
  if (!hasMedia && messageType !== "chat" && messageType !== "text") return null
  const media = hasMedia ? normalizeInboundWhatsAppMedia(payload.media, messageType, providerMessageId) : undefined
  const text = hasMedia && !media
    ? unsupportedWhatsAppMediaPlaceholder(messageType)
    : stringValue(payload.body).trim()
  if (!text && !media) return null

  const senderName = stringValue(payload.senderName).trim()
  return {
    providerMessageId,
    externalChatId,
    senderHandle,
    ...(senderName ? { senderName } : {}),
    text,
    ...(media ? { media } : {}),
    occurredAt,
  }
}

const WHATSAPP_MEDIA_MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/
const WHATSAPP_MEDIA_BASE64 = /^[A-Za-z0-9+/=\r\n]+$/

const WHATSAPP_MEDIA_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "application/pdf": "pdf",
}

function normalizeInboundWhatsAppMedia(
  value: unknown,
  messageType: string,
  providerMessageId: string,
): NormalizedInboundWhatsAppMedia | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const mimeType = stringValue(record.mimeType).trim().toLowerCase()
  const data = stringValue(record.data)
  if (!WHATSAPP_MEDIA_MIME_TYPE.test(mimeType)) return undefined
  if (!data || !WHATSAPP_MEDIA_BASE64.test(data)) return undefined
  // Base64 encodes 3 bytes per 4 characters; reject oversize media before persistence.
  if (Math.floor(data.replace(/\s/g, "").length * 3 / 4) > MAX_ATTACHMENT_BYTES) return undefined
  const rawFileName = stringValue(record.fileName).trim()
  const fileName = rawFileName
    ? sanitizeAttachmentName(rawFileName)
    : sanitizeAttachmentName(
        `whatsapp-${messageType || "media"}-${providerMessageId}.${WHATSAPP_MEDIA_EXTENSIONS[mimeType] ?? "bin"}`,
      )
  return { fileName, mimeType, data }
}

export function unsupportedWhatsAppMediaPlaceholder(messageType: string): string {
  const safeType = messageType.trim().toLowerCase()
  const label = /^[a-z0-9_-]{1,32}$/.test(safeType) ? safeType : "unknown"
  return `[Unsupported WhatsApp media: ${label}]`
}

export function whatsappAcknowledgementStatus(
  ack: unknown,
): WhatsAppAcknowledgementStatus | null {
  if (typeof ack !== "number" || !Number.isInteger(ack) || ack <= 0) return null
  if (ack >= 3) return "read"
  return ack === 2 ? "delivered" : "sent"
}

export function createWhatsAppEvidenceDraftAdapter(input: {
  repository: ConversationDraftRepository
  env: InboundAiEnv
  ai?: (input: Parameters<typeof classifyAndDraftInbound>[0]) => Promise<InboundAiResult | null>
}): ConversationEvidenceDraftService {
  return {
    async createDraft({ actor, conversationId }) {
      const existing = await input.repository.findLiveConversation(actor, conversationId)
      const latestMessage = existing?.messages.at(-1)
      if (existing?.draft
        && latestMessage?.direction === "incoming"
        && latestMessage.status === "draft-suggested") {
        return {
          status: "generated",
          draft: {
            intent: existing.intent,
            confidence: existing.confidence,
            language: existing.language,
            aiNote: existing.aiNote,
            paragraphs: existing.draft.paragraphs,
            evidence: existing.draft.evidence,
          },
        }
      }
      return generateConversationDraft({
        actor,
        conversationId,
        repository: input.repository,
        env: input.env,
        ai: input.ai,
      })
    },
  }
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function dateValue(value: unknown): Date | null {
  const date = value instanceof Date
    ? new Date(value.getTime())
    : typeof value === "string" || typeof value === "number"
      ? new Date(value)
      : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

function isOneToOneChat(chatId: string): boolean {
  return /^(?:\+?[1-9]\d{6,14})@(?:c\.us|s\.whatsapp\.net)$/.test(chatId.trim().toLowerCase())
}

function internationalHandle(value: string): string {
  const normalized = value.trim().toLowerCase()
  const localPart = normalized.replace(/@(?:c\.us|s\.whatsapp\.net)$/, "").replace(/^\+/, "")
  return /^[1-9]\d{6,14}$/.test(localPart) ? `+${localPart}` : ""
}
