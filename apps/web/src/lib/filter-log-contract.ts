export const PUBLIC_FILTERED_EMAIL_CATEGORIES = [
  "marketing_newsletter",
  "personal_internal",
  "transactional_system",
  "out_of_office",
  "bounce",
  "spam_phishing",
] as const

export type PublicFilteredEmailCategory = typeof PUBLIC_FILTERED_EMAIL_CATEGORIES[number]

export const PUBLIC_FILTERED_RESTORE_STATES = ["available", "restore_pending", "restored"] as const
export type PublicFilteredRestoreState = typeof PUBLIC_FILTERED_RESTORE_STATES[number]

export interface PublicFilteredEmailItem {
  ingestId: string
  senderAddress: string
  senderName: string
  subject: string
  receivedAt: string | null
  category: PublicFilteredEmailCategory
  classificationConfidence: number
  reasonCodes: string[]
  retentionExpiresAt: string
  restoreState: PublicFilteredRestoreState
}

export interface PublicFilteredEmailPage {
  items: PublicFilteredEmailItem[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface PublicPendingRestore {
  ingestId: string
  state: "restore_pending"
}

export const FILTER_LOG_INVALID_RESPONSE_MESSAGE = "邮件接口返回了无法识别的响应。"

const SAFE_REASON_CODES = new Set([
  "bounce_detected",
  "phishing_language_detected",
  "out_of_office_detected",
  "internal_sender_detected",
  "protected_contact_linkage",
  "protected_thread_linkage",
  "protected_campaign_linkage",
  "newsletter_headers_detected",
  "automated_transaction_detected",
  "campaign_reply_detected",
  "semantic_fallback_required",
  "classification_conflict",
  "model_unavailable",
])

const SAFE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  classification_not_found: "未找到该过滤记录。",
  not_filtered: "该邮件不在可恢复的过滤记录中。",
  source_expired: "原始邮件已超过可恢复期限。",
  source_mailbox_changed: "邮箱状态已变化，无法安全恢复原始邮件。",
  idempotency_conflict: "重复操作与原请求不一致。",
  invalid_category: "不支持该邮件分类。",
  invalid_pagination: "分页参数无效。",
  invalid_request: "请求内容无效。",
  service_unavailable: "邮件分类暂时不可用，请稍后重试。",
}

export function projectFilteredEmailPage(value: unknown, requireSuccessEnvelope = false): PublicFilteredEmailPage | null {
  if (!isPlainRecord(value)) return null
  if (requireSuccessEnvelope && ownData(value, "ok") !== true) return null
  const rawItems = ownData(value, "items")
  const page = boundedInteger(ownData(value, "page"), 1, 10_000)
  const pageSize = boundedInteger(ownData(value, "pageSize"), 1, 100)
  const total = boundedInteger(ownData(value, "total"), 0, Number.MAX_SAFE_INTEGER)
  const totalPages = boundedInteger(ownData(value, "totalPages"), 0, Number.MAX_SAFE_INTEGER)
  if (!isDenseArray(rawItems) || page === null || pageSize === null || total === null || totalPages === null) return null
  if (rawItems.length > pageSize || totalPages !== (total ? Math.ceil(total / pageSize) : 0)) return null
  const items: PublicFilteredEmailItem[] = []
  for (let index = 0; index < rawItems.length; index += 1) {
    const item = projectFilteredEmailItem(ownData(rawItems, String(index)))
    if (!item) return null
    items.push(item)
  }
  if (items.length > total) return null
  return { items, page, pageSize, total, totalPages }
}

export function projectQueuedRestore(value: unknown): PublicPendingRestore | null {
  if (!isPlainRecord(value)) return null
  const ingestId = boundedString(ownData(value, "emailIngestId"), 1, 256)
  return ingestId && ownData(value, "sourceState") === "restore_pending"
    ? { ingestId, state: "restore_pending" }
    : null
}

export function projectPendingRestoreEnvelope(value: unknown): PublicPendingRestore | null {
  if (!isPlainRecord(value) || ownData(value, "ok") !== true) return null
  const restore = ownData(value, "restore")
  if (!isPlainRecord(restore)) return null
  const ingestId = boundedString(ownData(restore, "ingestId"), 1, 256)
  return ingestId && ownData(restore, "state") === "restore_pending"
    ? { ingestId, state: "restore_pending" }
    : null
}

export function projectSafeFilterLogError(value: unknown): {
  ok: false
  error: { code: string; message: string }
} | null {
  if (!isPlainRecord(value) || ownData(value, "ok") !== false) return null
  const error = ownData(value, "error")
  if (!isPlainRecord(error)) return null
  const code = boundedString(ownData(error, "code"), 1, 64)
  const message = boundedString(ownData(error, "message"), 1, 500)
  if (!code || !message || !Object.hasOwn(SAFE_ERROR_MESSAGES, code)) return null
  return { ok: false, error: { code, message: SAFE_ERROR_MESSAGES[code] } }
}

function projectFilteredEmailItem(value: unknown): PublicFilteredEmailItem | null {
  if (!isPlainRecord(value)) return null
  const ingestId = boundedString(ownData(value, "ingestId"), 1, 256)
  const senderAddress = boundedString(ownData(value, "senderAddress"), 0, 320)
  const senderName = boundedString(ownData(value, "senderName"), 0, 256)
  const subject = boundedString(ownData(value, "subject"), 0, 998)
  const receivedValue = ownData(value, "receivedAt")
  const receivedAt = receivedValue === null ? null : isoDate(receivedValue)
  const categoryValue = ownData(value, "category")
  const confidence = finiteNumber(ownData(value, "classificationConfidence"), 0, 1)
  const reasonCodes = safeReasonCodes(ownData(value, "reasonCodes"))
  const retentionExpiresAt = isoDate(ownData(value, "retentionExpiresAt"))
  const restoreValue = ownData(value, "restoreState")
  if (
    ingestId === null
    || senderAddress === null
    || senderName === null
    || subject === null
    || (receivedValue !== null && receivedAt === null)
    || !PUBLIC_FILTERED_EMAIL_CATEGORIES.includes(categoryValue as PublicFilteredEmailCategory)
    || confidence === null
    || reasonCodes === null
    || retentionExpiresAt === null
    || !PUBLIC_FILTERED_RESTORE_STATES.includes(restoreValue as PublicFilteredRestoreState)
  ) return null
  return {
    ingestId,
    senderAddress,
    senderName,
    subject,
    receivedAt,
    category: categoryValue as PublicFilteredEmailCategory,
    classificationConfidence: confidence,
    reasonCodes,
    retentionExpiresAt,
    restoreState: restoreValue as PublicFilteredRestoreState,
  }
}

function safeReasonCodes(value: unknown): string[] | null {
  if (!isDenseArray(value) || value.length < 1 || value.length > 32) return null
  const result: string[] = []
  for (let index = 0; index < value.length; index += 1) {
    const reason = ownData(value, String(index))
    if (typeof reason !== "string" || !SAFE_REASON_CODES.has(reason)) return null
    result.push(reason)
  }
  return result
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isDenseArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !("value" in descriptor)) return false
  }
  return true
}

function ownData(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  return descriptor && "value" in descriptor ? descriptor.value : undefined
}

function boundedString(value: unknown, minimum: number, maximum: number): string | null {
  return typeof value === "string"
    && value.length >= minimum
    && value.length <= maximum
    && !hasUnsafeControlCharacter(value)
    ? value
    : null
}

function hasUnsafeControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if ((code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127) {
      return true
    }
  }
  return false
}

function finiteNumber(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum
    ? value
    : null
}

function boundedInteger(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : null
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 32) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? value : null
}
