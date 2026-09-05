import { createHash } from "node:crypto"

import type { LiveConversationRecord } from "./inbound-email-prisma-repository"
import type { GenerateConversationDraftResult } from "./inbound-email-draft"
import type { EmailSyncSummary } from "./inbound-email-sync"
import { actorCan, hasInboxReplyRole, type RequestActor } from "./request-actor"
import { projectFilteredEmailPage, projectQueuedRestore } from "../lib/filter-log-contract"
import {
  EmailClassificationRepositoryError,
  type QueuedEmailRestore,
} from "./email/email-classification-repository"
import {
  SALES_MAIL_CATEGORIES,
  type SalesMailCategory,
} from "./email/sales-mail-types"

export const LIVE_CONVERSATION_CATEGORY_FILTERS = [
  "all_valid",
  "customer_buyer",
  "qualified_prospect",
  "uncertain",
] as const

export type LiveConversationCategoryFilter = typeof LIVE_CONVERSATION_CATEGORY_FILTERS[number]

export interface LiveConversationCounts {
  all_valid: number
  customer_buyer: number
  qualified_prospect: number
  uncertain: number
  /** 所有当前可见会话中的未读入站消息数。 */
  unreadCount: number
  /** 首条入站消息到其后首条出站消息的会话平均分钟数；无完整配对时为 null。 */
  averageFirstResponseMinutes: number | null
}

export const FILTERED_EMAIL_CATEGORIES = [
  "marketing_newsletter",
  "personal_internal",
  "transactional_system",
  "out_of_office",
  "bounce",
  "spam_phishing",
] as const

export type FilteredEmailCategory = typeof FILTERED_EMAIL_CATEGORIES[number]

export interface FilteredEmailListInput {
  tenantId: string
  category: FilteredEmailCategory | null
  query: string
  page: number
  pageSize: number
}

export interface FilteredEmailPage {
  items: Array<{
    ingestId: string
    senderAddress: string
    senderName: string
    subject: string
    receivedAt: string | null
    category: FilteredEmailCategory
    classificationConfidence: number
    reasonCodes: string[]
    retentionExpiresAt: string
    restoreState: "available" | "restore_pending" | "restored"
  }>
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface ReclassifiedConversation {
  conversationId: string
  salesCategory: SalesMailCategory
  leadId: string | null
  classificationConfidence: number | null
}

export interface InboundEmailSyncStatus {
  running: boolean
  lastRunAt: string | null
  summaries: EmailSyncSummary[]
}

export interface ConversationUserStatePatch {
  starred?: boolean
  read?: boolean
  archived?: boolean
}

export interface ConversationUserStateResult {
  starred: boolean
  read: boolean
  archived: boolean
}

export interface MessageTranslationRecord {
  id: string
  originalText: string
  translatedText: string | null
  translatedLanguage: string | null
  translationSourceHash: string | null
  translatedAt: Date | null
}

export interface MessageTranslationRepository {
  findMessageForTranslation(
    actor: RequestActor,
    conversationId: string,
    messageId: string,
  ): Promise<MessageTranslationRecord | null>
  saveMessageTranslation(input: {
    actor: RequestActor
    conversationId: string
    messageId: string
    originalText: string
    translatedText: string
    translatedLanguage: string
    translationSourceHash: string
    translatedAt: Date
  }): Promise<MessageTranslationRecord | null>
}

export type MessageTranslationResult =
  | {
      status: "translated"
      translation: {
        messageId: string
        translatedText: string
        translatedLanguage: string
        translatedAt: string
        cached: boolean
      }
    }
  | { status: "not-found" | "unavailable" | "source-changed" }

export type MessageTranslationProvider = (input: {
  text: string
  targetLanguage: string
}) => Promise<string | null>

export interface InboundEmailApiContext {
  actor: RequestActor
  actorMemberId?: string | null
  syncNow(): Promise<EmailSyncSummary[]>
  getStatus(): InboundEmailSyncStatus
  listConversations(
    actor: RequestActor,
    category: LiveConversationCategoryFilter,
  ): Promise<LiveConversationRecord[]>
  countConversations?(actor: RequestActor): Promise<LiveConversationCounts>
  listFilteredEmail?(input: FilteredEmailListInput): Promise<FilteredEmailPage>
  queueRestore?(input: {
    tenantId: string
    emailIngestId: string
    actorMemberId: string | null
  }): Promise<QueuedEmailRestore>
  reclassifyConversation?(input: {
    tenantId: string
    conversationId: string
    salesCategory: SalesMailCategory
    reason: string
    actorMemberId: string | null
    idempotencyKey: string
  }): Promise<ReclassifiedConversation>
  generateDraft(actor: RequestActor, conversationId: string): Promise<GenerateConversationDraftResult>
  translateMessage?(
    actor: RequestActor,
    conversationId: string,
    messageId: string,
    targetLanguage: string,
  ): Promise<MessageTranslationResult>
  updateConversationState?(
    actor: RequestActor,
    conversationId: string,
    patch: ConversationUserStatePatch,
  ): Promise<ConversationUserStateResult | null>
  readAttachment?(actor: RequestActor, attachmentId: string): Promise<{ fileName: string; mimeType: string; bytes: Uint8Array } | null>
}

const INBOUND_PATHS = new Set([
  "/api/v1/email-sync",
  "/api/v1/email-sync/status",
  "/api/v1/conversations",
])

export function isInboundEmailApiPath(pathname: string): boolean {
  return INBOUND_PATHS.has(pathname)
    || draftConversationId(pathname) !== null
    || translationPathIds(pathname) !== null
    || stateConversationId(pathname) !== null
    || attachmentContentId(pathname) !== null
    || salesCategoryConversationId(pathname) !== null
    || restoreEmailIngestId(pathname) !== null
    || pathname === "/api/v1/email-classifications/filtered"
}

export async function handleInboundEmailApiRequest(
  request: Request,
  context: InboundEmailApiContext,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname
  try {
    const attachmentId = attachmentContentId(pathname)
    if (attachmentId && request.method === "GET") {
      const attachment = context.readAttachment ? await context.readAttachment(context.actor, attachmentId) : null
      if (!attachment) {
        return json({ ok: false, error: { message: "未找到该附件。" } }, 404)
      }
      const body = new ArrayBuffer(attachment.bytes.length)
      new Uint8Array(body).set(attachment.bytes)
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": attachment.mimeType,
          "Content-Length": String(attachment.bytes.length),
          "Content-Disposition": contentDisposition(attachment.fileName),
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      })
    }
    if (pathname === "/api/v1/email-sync" && request.method === "POST") {
      return json({ ok: true, summaries: await context.syncNow() })
    }
    if (pathname === "/api/v1/email-sync/status" && request.method === "GET") {
      return json({ ok: true, status: context.getStatus() })
    }
    if (pathname === "/api/v1/conversations" && request.method === "GET") {
      // Function gate: the unified inbox requires the inbox.read grant.
      if (!actorCan(context.actor, "inbox.read")) {
        return apiError(403, "forbidden", "当前账号无统一回复权限。")
      }
      const category = liveConversationCategory(url.searchParams.get("category"))
      if (!category) return apiError(400, "invalid_category", "不支持该邮件分类。")
      const [conversations, counts] = await Promise.all([
        context.listConversations(context.actor, category),
        context.countConversations?.(context.actor)
          ?? Promise.resolve({
            all_valid: 0, customer_buyer: 0, qualified_prospect: 0, uncertain: 0,
            unreadCount: 0, averageFirstResponseMinutes: null,
          }),
      ])
      return json({
        ok: true,
        conversations: conversations.map(publicLiveConversation),
        counts,
      })
    }
    const translationIds = translationPathIds(pathname)
    if (translationIds && request.method === "POST") {
      if (!actorCan(context.actor, "inbox.read")) {
        return apiError(403, "forbidden", "当前账号无统一回复权限。")
      }
      const targetLanguage = await readTargetLanguage(request)
      if (!targetLanguage) {
        return apiError(400, "invalid_target_language", "目标语言无效。")
      }
      if (!context.translateMessage) {
        return apiError(503, "translation_unavailable", "翻译失败，请稍后重试。")
      }
      const result = await context.translateMessage(
        context.actor,
        translationIds.conversationId,
        translationIds.messageId,
        targetLanguage,
      )
      if (result.status === "translated") return json({ ok: true, translation: result.translation })
      if (result.status === "not-found") {
        return apiError(404, "translation_message_not_found", "未找到该会话消息。")
      }
      if (result.status === "source-changed") {
        return apiError(409, "translation_source_changed", "消息内容已更新，请重试翻译。")
      }
      return apiError(503, "translation_unavailable", "翻译失败，请稍后重试。")
    }
    const stateId = stateConversationId(pathname)
    if (stateId && request.method === "PATCH") {
      if (!actorCan(context.actor, "inbox.read")) {
        return apiError(403, "forbidden", "当前账号无统一回复权限。")
      }
      const patch = await readConversationStatePatch(request)
      if (!patch) return apiError(400, "invalid_conversation_state", "会话状态请求无效。")
      if (!context.updateConversationState) {
        return apiError(503, "conversation_state_unavailable", "会话状态暂时无法保存。")
      }
      const state = await context.updateConversationState(context.actor, stateId, patch)
      if (!state) return apiError(404, "conversation_not_found", "未找到该邮件会话。")
      return json({ ok: true, state })
    }
    if (pathname === "/api/v1/email-classifications/filtered" && request.method === "GET") {
      const category = filteredEmailCategory(url.searchParams.get("category"))
      if (category === undefined) return apiError(400, "invalid_category", "不支持该邮件分类。")
      const page = positiveInteger(url.searchParams.get("page"), 1, 10_000)
      const pageSize = positiveInteger(url.searchParams.get("pageSize"), 20, 100)
      if (!page || !pageSize) return apiError(400, "invalid_pagination", "分页参数无效。")
      if (!context.listFilteredEmail) return apiError(503, "unavailable", "邮件筛选服务暂时不可用。")
      const result = await context.listFilteredEmail({
        tenantId: context.actor.tenantId,
        category,
        query: (url.searchParams.get("q") ?? "").trim().slice(0, 200),
        page,
        pageSize,
      })
      return json(publicFilteredEmailPage(result))
    }
    const restoreIngestId = restoreEmailIngestId(pathname)
    if (restoreIngestId && request.method === "POST") {
      if (!context.queueRestore) return apiError(503, "unavailable", "邮件恢复服务暂时不可用。")
      const restore = await context.queueRestore({
        tenantId: context.actor.tenantId,
        emailIngestId: restoreIngestId,
        actorMemberId: context.actorMemberId ?? null,
      })
      const pending = projectQueuedRestore(restore)
      if (!pending) throw new Error("Invalid filtered email restore result")
      return json({
        ok: true,
        restore: pending,
      }, 202)
    }
    const salesCategoryId = salesCategoryConversationId(pathname)
    if (salesCategoryId && request.method === "PUT") {
      const idempotencyKey = request.headers.get("Idempotency-Key")?.trim() ?? ""
      if (!idempotencyKey) {
        return apiError(400, "idempotency_key_required", "请提供幂等操作标识。")
      }
      const body = await readSalesCategoryBody(request)
      if (!body) return apiError(400, "invalid_request", "请求内容无效。")
      if (!context.reclassifyConversation) return apiError(503, "unavailable", "邮件分类服务暂时不可用。")
      const conversation = await context.reclassifyConversation({
        tenantId: context.actor.tenantId,
        conversationId: salesCategoryId,
        salesCategory: body.salesCategory,
        reason: body.reason,
        actorMemberId: context.actorMemberId ?? null,
        idempotencyKey,
      })
      return json({
        ok: true,
        conversation: {
          id: conversation.conversationId,
          salesCategory: conversation.salesCategory,
          leadId: conversation.leadId,
          salesClassificationConfidence: conversation.classificationConfidence,
        },
      })
    }
    const conversationId = draftConversationId(pathname)
    if (conversationId && request.method === "POST") {
      if (!hasInboxReplyRole(context.actor)) {
        return json({ ok: false, error: { message: "当前角色仅可查看邮件会话。" } }, 403)
      }
      const result = await context.generateDraft(context.actor, conversationId)
      if (result.status === "generated") return json({ ok: true, draft: result.draft })
      if (result.status === "forbidden") {
        return json({ ok: false, error: { message: "当前角色仅可查看邮件会话。" } }, 403)
      }
      if (result.status === "not-found") {
        return json({ ok: false, error: { message: "未找到该邮件会话。" } }, 404)
      }
      if (result.status === "no-incoming") {
        return json({ ok: false, error: { message: "收到客户来信后才能生成建议回复。" } }, 409)
      }
      if (result.status === "ineligible") {
        return json({ ok: false, error: { message: "待判断邮件不能生成建议回复。" } }, 409)
      }
      return json({ ok: false, error: { message: "AI 建议回复暂时生成失败，请稍后重试。" } }, 503)
    }
    return json({ ok: false, error: { message: "邮件接口不存在。" } }, 404)
  } catch (error) {
    if (error instanceof EmailClassificationRepositoryError) {
      return classificationRepositoryError(error)
    }
    if (isCodedError(error)) return codedRepositoryError(error.code)
    return json({ ok: false, error: { message: "邮件同步暂时不可用，请稍后重试。" } }, 503)
  }
}

function attachmentContentId(pathname: string): string | null {
  const match = /^\/api\/v1\/attachments\/([^/]+)\/content$/.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "attachment"
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

function publicLiveConversation(conversation: LiveConversationRecord): Record<string, unknown> {
  const normalizedCustomerName = normalizedIdentityText(conversation.customerName)
  const normalizedCustomerCompany = normalizedIdentityText(conversation.customerCompany)
  if (conversation.salesCategory !== "uncertain") {
    return {
      ...conversation,
      customerName: normalizedCustomerName,
      customerCompany: normalizedCustomerCompany,
      leadId: conversation.leadId ?? null,
      ...(conversation.customer ? {
        customer: {
          ...conversation.customer,
          company: normalizedIdentityText(conversation.customer.company),
          contactName: normalizedIdentityText(conversation.customer.contactName),
        },
      } : {}),
    }
  }
  const safe = {
    ...conversation,
    customerName: normalizedCustomerName,
    customerCompany: null,
    leadId: null,
  } as Record<string, unknown>
  for (const key of [
    "customer",
    "aiNote",
    "draft",
    "credibilityScore",
    "maturityScore",
    "priorityScore",
    "conversionProbability",
    "conversionState",
    "scoreUpdatedAt",
  ]) {
    delete safe[key]
  }
  return safe
}

function normalizedIdentityText(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ""
  return normalized && normalized !== "待补全联系人" ? normalized : null
}

function publicFilteredEmailPage(result: FilteredEmailPage) {
  const projected = projectFilteredEmailPage(result)
  if (!projected) throw new Error("Invalid filtered email page")
  return {
    ok: true,
    items: projected.items,
    page: projected.page,
    pageSize: projected.pageSize,
    total: projected.total,
    totalPages: projected.totalPages,
  }
}
function draftConversationId(pathname: string): string | null {
  const match = /^\/api\/v1\/conversations\/([^/]+)\/draft$/.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function translationPathIds(pathname: string): { conversationId: string; messageId: string } | null {
  const match = /^\/api\/v1\/conversations\/([^/]+)\/messages\/([^/]+)\/translate$/.exec(pathname)
  if (!match) return null
  try {
    return {
      conversationId: decodeURIComponent(match[1]!),
      messageId: decodeURIComponent(match[2]!),
    }
  } catch {
    return null
  }
}

function stateConversationId(pathname: string): string | null {
  return decodedPathId(pathname, /^\/api\/v1\/conversations\/([^/]+)\/state$/)
}

function salesCategoryConversationId(pathname: string): string | null {
  return decodedPathId(pathname, /^\/api\/v1\/conversations\/([^/]+)\/sales-category$/)
}

function restoreEmailIngestId(pathname: string): string | null {
  return decodedPathId(pathname, /^\/api\/v1\/email-classifications\/([^/]+)\/restore$/)
}

function decodedPathId(pathname: string, expression: RegExp): string | null {
  const match = expression.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function liveConversationCategory(value: string | null): LiveConversationCategoryFilter | null {
  const normalized = value ?? "all_valid"
  return LIVE_CONVERSATION_CATEGORY_FILTERS.includes(normalized as LiveConversationCategoryFilter)
    ? normalized as LiveConversationCategoryFilter
    : null
}

function filteredEmailCategory(value: string | null): FilteredEmailCategory | null | undefined {
  if (!value) return null
  return FILTERED_EMAIL_CATEGORIES.includes(value as FilteredEmailCategory)
    ? value as FilteredEmailCategory
    : undefined
}

function positiveInteger(value: string | null, fallback: number, maximum: number): number | null {
  if (value === null || value === "") return fallback
  if (!/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= maximum ? parsed : null
}

async function readSalesCategoryBody(request: Request): Promise<{
  salesCategory: SalesMailCategory
  reason: string
} | null> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return null
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  if (
    typeof record.salesCategory !== "string"
    || !SALES_MAIL_CATEGORIES.includes(record.salesCategory as SalesMailCategory)
  ) return null
  if (record.reason !== undefined && typeof record.reason !== "string") return null
  const reason = typeof record.reason === "string"
    ? record.reason.trim().slice(0, 200)
    : "manual_review"
  return {
    salesCategory: record.salesCategory as SalesMailCategory,
    reason: reason || "manual_review",
  }
}

async function readTargetLanguage(request: Request): Promise<string | null> {
  const body = await readJsonObject(request)
  if (!body || typeof body.targetLanguage !== "string") return null
  const value = body.targetLanguage.trim()
  return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value) ? value : null
}

async function readConversationStatePatch(request: Request): Promise<ConversationUserStatePatch | null> {
  const body = await readJsonObject(request)
  if (!body) return null
  const patch: ConversationUserStatePatch = {}
  for (const key of ["starred", "read", "archived"] as const) {
    if (key in body) {
      if (typeof body[key] !== "boolean") return null
      patch[key] = body[key]
    }
  }
  return Object.keys(patch).length ? patch : null
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json() as unknown
    return body && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

export async function translateConversationMessage(input: {
  actor: RequestActor
  conversationId: string
  messageId: string
  targetLanguage: string
  repository: MessageTranslationRepository
  provider: MessageTranslationProvider
  now?: () => Date
}): Promise<MessageTranslationResult> {
  const message = await input.repository.findMessageForTranslation(
    input.actor,
    input.conversationId,
    input.messageId,
  )
  if (!message) return { status: "not-found" }
  const sourceHash = createHash("sha256").update(message.originalText).digest("hex")
  if (
    message.translatedText
    && message.translatedAt
    && message.translatedLanguage === input.targetLanguage
    && message.translationSourceHash === sourceHash
  ) {
    return {
      status: "translated",
      translation: publicTranslation(
        message.id,
        message.translatedText,
        message.translatedLanguage,
        message.translatedAt,
        true,
      ),
    }
  }
  const translatedText = (await input.provider({
    text: message.originalText,
    targetLanguage: input.targetLanguage,
  }))?.trim()
  if (!translatedText) return { status: "unavailable" }
  const saved = await input.repository.saveMessageTranslation({
    actor: input.actor,
    conversationId: input.conversationId,
    messageId: input.messageId,
    originalText: message.originalText,
    translatedText,
    translatedLanguage: input.targetLanguage,
    translationSourceHash: sourceHash,
    translatedAt: (input.now ?? (() => new Date()))(),
  })
  if (!saved?.translatedText || !saved.translatedLanguage || !saved.translatedAt) {
    return { status: "source-changed" }
  }
  return {
    status: "translated",
    translation: publicTranslation(
      saved.id,
      saved.translatedText,
      saved.translatedLanguage,
      saved.translatedAt,
      false,
    ),
  }
}

function publicTranslation(
  messageId: string,
  translatedText: string,
  translatedLanguage: string,
  translatedAt: Date,
  cached: boolean,
) {
  return {
    messageId,
    translatedText,
    translatedLanguage,
    translatedAt: translatedAt.toISOString(),
    cached,
  }
}

function classificationRepositoryError(error: EmailClassificationRepositoryError): Response {
  if (error.code === "not_found") {
    return apiError(404, "classification_not_found", "未找到该过滤记录。")
  }
  if (error.code === "not_filtered") {
    return apiError(409, "not_filtered", "该邮件不在可恢复的过滤记录中。")
  }
  if (error.code === "source_expired") {
    return apiError(410, "source_expired", "原始邮件已超过可恢复期限。")
  }
  if (error.code === "uid_validity_changed") {
    return apiError(409, "source_mailbox_changed", "邮箱状态已变化，无法安全恢复原始邮件。")
  }
  if (error.code === "idempotency_conflict") {
    return apiError(409, "idempotency_conflict", "重复操作与原请求不一致。")
  }
  return apiError(400, "invalid_request", "请求内容无效。")
}

function isCodedError(error: unknown): error is { code: string } {
  return Boolean(error && typeof error === "object" && "code" in error && typeof error.code === "string")
}

function codedRepositoryError(code: string): Response {
  if (code === "conversation_not_found") {
    return apiError(404, "conversation_not_found", "未找到该邮件会话。")
  }
  if (code === "classification_conflict") {
    return apiError(409, "classification_conflict", "邮件身份存在冲突，无法安全修改分类。")
  }
  if (code === "invalid_state") {
    return apiError(409, "invalid_state", "该邮件当前状态不能修改分类。")
  }
  return apiError(503, "service_unavailable", "邮件分类暂时不可用，请稍后重试。")
}

function apiError(status: number, code: string, message: string): Response {
  return json({ ok: false, error: { code, message } }, status)
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
