import { markLocalError } from '@/i18n/local-error'
import type { TranslationKey } from '@/i18n/types'

export interface WhatsAppClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  idempotencyKey?: string
}

export interface PublicWhatsAppAccount {
  id: string
  ownerUserId: string
  phoneNumber: string | null
  displayName: string
  status: string
  dailyLimit: number
  sentToday: number
  lastConnectedAt: string | null
  lastDisconnectedAt: string | null
  lastActivityAt: string | null
  createdAt: string
  updatedAt: string
  reconnectAllowedAt: string | null
  error: string | null
}

export interface WhatsAppConnectionStatus {
  accountId: string
  status: string
  phoneNumber: string | null
  displayName: string
  ownerUserId: string
  lastConnectedAt: string | null
  lastDisconnectedAt: string | null
  lastActivityAt: string | null
  createdAt: string
  updatedAt: string
  reconnectAllowedAt: string | null
  error: string | null
  connectionCode: {
    type: "qr" | "pairing-code"
    value: string
    createdAt: string
    expiresAt: string
  } | null
}

export type PublicWhatsAppJobStatus = "pending" | "processing" | "completed" | "retryable" | "failed"
export type PublicWhatsAppMessageStatus =
  | "pending"
  | "sending"
  | "provider-accepted"
  | "sent"
  | "delivered"
  | "read"
  | "manual-review"
  | "failed"

export type WhatsAppApiResponse<T extends Record<string, unknown>> = T & {
  ok: boolean
  error?: {
    code: string
    message: string
    reconnectAllowedAt?: string
  }
}

export function listWhatsAppAccounts(
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ accounts: PublicWhatsAppAccount[] }>> {
  return requestWhatsAppApi("/api/v1/whatsapp/accounts", { method: "GET" }, config, projectAccountList)
}

export function createWhatsAppAccount(
  input: { displayName?: string },
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ account: PublicWhatsAppAccount }>> {
  return requestWhatsAppApi("/api/v1/whatsapp/accounts", jsonRequest("POST", input), config, projectSingleAccount)
}

export function getWhatsAppAccountStatus(
  accountId: string,
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ status: WhatsAppConnectionStatus }>> {
  return requestWhatsAppApi(`${accountPath(accountId)}/status`, { method: "GET" }, config, projectStatusResponse)
}

export function connectWhatsAppAccount(
  accountId: string,
  input: { pairingPhoneNumber?: string } = {},
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ account: PublicWhatsAppAccount; operation: { status: PublicWhatsAppJobStatus } }>> {
  return lifecycleRequest(accountId, "connect", input, config)
}

export function reconnectWhatsAppAccount(
  accountId: string,
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ account: PublicWhatsAppAccount; operation: { status: PublicWhatsAppJobStatus } }>> {
  return lifecycleRequest(accountId, "reconnect", {}, config)
}

export function stopWhatsAppAccount(
  accountId: string,
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ account: PublicWhatsAppAccount; operation: { status: PublicWhatsAppJobStatus } }>> {
  return lifecycleRequest(accountId, "stop", {}, config)
}

export function deleteWhatsAppAccount(
  accountId: string,
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{ account: PublicWhatsAppAccount; operation: { status: PublicWhatsAppJobStatus } }>> {
  return requestWhatsAppApi(accountPath(accountId), {
    method: "DELETE",
    headers: idempotencyHeaders(config.idempotencyKey),
  }, config, projectLifecycleResponse)
}

export function sendWhatsAppMessage(
  accountId: string,
  input: { recipient: string; text: string; idempotencyKey: string },
  config: WhatsAppClientConfig = {},
): Promise<WhatsAppApiResponse<{
  job: { id: string; status: PublicWhatsAppJobStatus }
  conversation: { id: string }
  message: { id: string; status: PublicWhatsAppMessageStatus }
}>> {
  const idempotencyKey = input.idempotencyKey.trim()
  if (!idempotencyKey) {
    return Promise.resolve(clientError("invalid_request", "发送 WhatsApp 消息需要幂等键。", undefined, "settings.whatsapp.idempotencyRequired"))
  }
  return requestWhatsAppApi(`${accountPath(accountId)}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      recipient: input.recipient,
      text: input.text,
    }),
  }, config, projectMessageResponse)
}

function lifecycleRequest(
  accountId: string,
  action: "connect" | "reconnect" | "stop",
  body: Record<string, unknown>,
  config: WhatsAppClientConfig,
) {
  return requestWhatsAppApi<{
    account: PublicWhatsAppAccount
    operation: { status: PublicWhatsAppJobStatus }
  }>(`${accountPath(accountId)}/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...idempotencyHeaders(config.idempotencyKey),
    },
    body: JSON.stringify(body),
  }, config, projectLifecycleResponse)
}

async function requestWhatsAppApi<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: WhatsAppClientConfig,
  project: (body: Record<string, unknown>) => T | null,
): Promise<WhatsAppApiResponse<T>> {
  try {
    const response = await (config.fetch ?? fetch)(`${apiBaseUrl(config.apiBaseUrl)}${path}`, init)
    const parsed = await response.json().catch(() => null)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return clientError<T>("unavailable", "WhatsApp 服务返回了无法识别的响应。", undefined, "settings.whatsapp.malformedResponse")
    }
    if (!response.ok || !("ok" in parsed) || parsed.ok !== true) {
      const code = responseErrorCode(parsed, response.status)
      if (code === "authentication_cooldown") {
        const reconnectAllowedAt = responseReconnectAllowedAt(parsed)
        if (!reconnectAllowedAt) return clientError<T>("unavailable", localizedError("unavailable"))
        return clientError<T>(code, localizedError(code), reconnectAllowedAt)
      }
      return clientError<T>(code, localizedError(code))
    }
    const projected = project(parsed as Record<string, unknown>)
    if (!projected) return clientError<T>("unavailable", "WhatsApp 服务返回了无法识别的响应。", undefined, "settings.whatsapp.malformedResponse")
    return { ok: true, ...projected }
  } catch {
    return clientError<T>("unavailable", "无法连接 WhatsApp 服务，请稍后重试。", undefined, "settings.whatsapp.serviceUnavailable")
  }
}

function projectAccountList(body: Record<string, unknown>): { accounts: PublicWhatsAppAccount[] } | null {
  if (!Array.isArray(body.accounts)) return null
  const accounts = body.accounts.map(projectAccount)
  return accounts.every((account): account is PublicWhatsAppAccount => Boolean(account))
    ? { accounts }
    : null
}

function projectSingleAccount(body: Record<string, unknown>): { account: PublicWhatsAppAccount } | null {
  const account = projectAccount(body.account)
  return account ? { account } : null
}

function projectLifecycleResponse(body: Record<string, unknown>): {
  account: PublicWhatsAppAccount
  operation: { status: PublicWhatsAppJobStatus }
} | null {
  const account = projectAccount(body.account)
  const operation = record(body.operation)
  if (!account || !operation || !jobStatus(operation.status)) return null
  return { account, operation: { status: operation.status } }
}

function projectStatusResponse(body: Record<string, unknown>): { status: WhatsAppConnectionStatus } | null {
  const value = record(body.status)
  if (!value
    || !stringValue(value.accountId)
    || !accountStatus(value.status)
    || !nullableString(value.phoneNumber)
    || typeof value.displayName !== "string"
    || !stringValue(value.ownerUserId)
    || !nullableString(value.lastConnectedAt)
    || !nullableString(value.lastDisconnectedAt)
    || !nullableString(value.lastActivityAt)
    || !stringValue(value.createdAt)
    || !stringValue(value.updatedAt)
    || !nullableIsoTimestamp(value.reconnectAllowedAt)
    || !nullableString(value.error)) return null
  const connectionCode = projectConnectionCode(value.connectionCode)
  if (value.connectionCode !== null && !connectionCode) return null
  return {
    status: {
      accountId: value.accountId,
      status: value.status,
      phoneNumber: value.phoneNumber,
      displayName: value.displayName,
      ownerUserId: value.ownerUserId,
      lastConnectedAt: value.lastConnectedAt,
      lastDisconnectedAt: value.lastDisconnectedAt,
      lastActivityAt: value.lastActivityAt,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      reconnectAllowedAt: value.reconnectAllowedAt,
      error: value.error,
      connectionCode,
    } as WhatsAppConnectionStatus,
  }
}

function projectMessageResponse(body: Record<string, unknown>): {
  job: { id: string; status: PublicWhatsAppJobStatus }
  conversation: { id: string }
  message: { id: string; status: PublicWhatsAppMessageStatus }
} | null {
  const job = record(body.job)
  const conversation = record(body.conversation)
  const message = record(body.message)
  if (!job || !stringValue(job.id) || !jobStatus(job.status)
    || !conversation || !stringValue(conversation.id)
    || !message || !stringValue(message.id) || !messageStatus(message.status)) {
    return null
  }
  return {
    job: { id: job.id, status: job.status },
    conversation: { id: conversation.id },
    message: { id: message.id, status: message.status },
  }
}

function projectAccount(value: unknown): PublicWhatsAppAccount | null {
  const account = record(value)
  if (!account
    || !stringValue(account.id)
    || !stringValue(account.ownerUserId)
    || !nullableString(account.phoneNumber)
    || typeof account.displayName !== "string"
    || !accountStatus(account.status)
    || !positiveInteger(account.dailyLimit)
    || !nonnegativeInteger(account.sentToday)
    || !nullableString(account.lastConnectedAt)
    || !nullableString(account.lastDisconnectedAt)
    || !nullableString(account.lastActivityAt)
    || !stringValue(account.createdAt)
    || !stringValue(account.updatedAt)
    || !nullableIsoTimestamp(account.reconnectAllowedAt)
    || !nullableString(account.error)) return null
  return {
    id: account.id,
    ownerUserId: account.ownerUserId,
    phoneNumber: account.phoneNumber,
    displayName: account.displayName,
    status: account.status,
    dailyLimit: account.dailyLimit,
    sentToday: account.sentToday,
    lastConnectedAt: account.lastConnectedAt,
    lastDisconnectedAt: account.lastDisconnectedAt,
    lastActivityAt: account.lastActivityAt,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    reconnectAllowedAt: account.reconnectAllowedAt,
    error: account.error,
  } as PublicWhatsAppAccount
}

function projectConnectionCode(value: unknown): WhatsAppConnectionStatus["connectionCode"] {
  if (value === null) return null
  const code = record(value)
  if (!code
    || (code.type !== "qr" && code.type !== "pairing-code")
    || !stringValue(code.value)
    || !stringValue(code.createdAt)
    || !stringValue(code.expiresAt)) return null
  return {
    type: code.type,
    value: code.value,
    createdAt: code.createdAt,
    expiresAt: code.expiresAt,
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function stringValue(value: unknown): value is string {
  return typeof value === "string" && Boolean(value)
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string"
}

function nullableIsoTimestamp(value: unknown): value is string | null {
  return value === null || isoTimestamp(value)
}

function isoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false
  const parsed = new Date(value)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0
}

function nonnegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0
}

function accountStatus(value: unknown): value is string {
  return typeof value === "string" && [
    "disconnected",
    "connecting",
    "connected",
    "reconnecting",
    "action-required",
    "stopped",
    "deleting",
    "error",
  ].includes(value)
}

function jobStatus(value: unknown): value is PublicWhatsAppJobStatus {
  return typeof value === "string"
    && ["pending", "processing", "completed", "retryable", "failed"].includes(value)
}

function messageStatus(value: unknown): value is PublicWhatsAppMessageStatus {
  return typeof value === "string"
    && ["pending", "sending", "provider-accepted", "sent", "delivered", "read", "manual-review", "failed"].includes(value)
}

function responseErrorCode(body: object, status: number): string {
  if ("error" in body && body.error && typeof body.error === "object" && !Array.isArray(body.error)) {
    const code = (body.error as Record<string, unknown>).code
    if (typeof code === "string" && [
      "invalid_request",
      "forbidden",
      "not_found",
      "rate_limited",
      "authentication_cooldown",
      "method_not_allowed",
      "unavailable",
    ].includes(code)) return code
  }
  if (status === 400) return "invalid_request"
  if (status === 403) return "forbidden"
  if (status === 404) return "not_found"
  if (status === 429) return "rate_limited"
  return "unavailable"
}

function localizedError(code: string): string {
  switch (code) {
    case "invalid_request": return "WhatsApp 请求内容无效。"
    case "forbidden": return "您无权执行此 WhatsApp 操作。"
    case "not_found": return "未找到 WhatsApp 账号。"
    case "rate_limited": return "WhatsApp 发送频率或额度已达上限，请稍后重试。"
    case "authentication_cooldown": return "WhatsApp 身份验证暂时暂停，请稍后重试。"
    case "method_not_allowed": return "不支持此 WhatsApp 操作。"
    default: return "WhatsApp 服务暂时不可用，请稍后重试。"
  }
}

const ERROR_COPY_KEYS: Record<string, TranslationKey> = {
  invalid_request: 'settings.whatsapp.error.invalidRequest',
  forbidden: 'settings.whatsapp.error.forbidden',
  not_found: 'settings.whatsapp.error.notFound',
  rate_limited: 'settings.whatsapp.error.rateLimited',
  authentication_cooldown: 'settings.whatsapp.error.authenticationCooldown',
  method_not_allowed: 'settings.whatsapp.error.methodNotAllowed',
}

function clientError<T extends Record<string, unknown> = Record<string, never>>(
  code: string,
  message: string,
  reconnectAllowedAt?: string,
  key?: TranslationKey,
): WhatsAppApiResponse<T> {
  return {
    ok: false,
    error: markLocalError({
      code,
      message,
      ...(reconnectAllowedAt ? { reconnectAllowedAt } : {}),
    }, { key: key ?? (Object.hasOwn(ERROR_COPY_KEYS, code) ? ERROR_COPY_KEYS[code] : 'settings.whatsapp.error.unavailable') }),
  } as WhatsAppApiResponse<T>
}

function responseReconnectAllowedAt(body: object): string | null {
  if (!("error" in body)) return null
  const error = record(body.error)
  return error && isoTimestamp(error.reconnectAllowedAt) ? error.reconnectAllowedAt : null
}

function accountPath(accountId: string): string {
  return `/api/v1/whatsapp/accounts/${encodeURIComponent(accountId)}`
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }
}

function idempotencyHeaders(value: string | undefined): Record<string, string> {
  const normalized = value?.trim()
  return normalized ? { "Idempotency-Key": normalized } : {}
}

function apiBaseUrl(value: string | undefined): string {
  const configured = value ?? import.meta.env.VITE_API_BASE_URL
  return configured?.trim().replace(/\/+$/, "") ?? ""
}
