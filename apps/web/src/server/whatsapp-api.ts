import {
  WhatsAppLifecycleCooldownError,
  type AcceptedPendingWhatsAppSend,
  type AcceptPendingWhatsAppSendInput,
} from "./whatsapp-prisma-repository"
import type { RequestActor } from "./request-actor"
import type {
  AcceptWhatsAppLifecycleInput,
  CreateWhatsAppAccountInput,
  WhatsAppAccountRecord,
  WhatsAppEventRecord,
} from "./whatsapp-types"
import { describeWhatsAppWorkerHeartbeat } from "./whatsapp-worker-entry"

export interface WhatsAppApiRepository {
  createAccount(actor: RequestActor, input: CreateWhatsAppAccountInput): Promise<WhatsAppAccountRecord>
  listAccounts(actor: RequestActor): Promise<WhatsAppAccountRecord[]>
  findAccount(actor: RequestActor, accountId: string): Promise<WhatsAppAccountRecord | null>
  acceptLifecycle(input: AcceptWhatsAppLifecycleInput): Promise<{
    account: WhatsAppAccountRecord
    job: { id: string; status: string }
  } | null>
  acceptPendingSend(input: AcceptPendingWhatsAppSendInput): Promise<AcceptedPendingWhatsAppSend>
}

export interface WhatsAppApiContext {
  actor: RequestActor
  repository: WhatsAppApiRepository
  now: () => Date
  randomUUID: () => string
  connectionCodeTtlMs: number
  workerHeartbeatStaleAfterMs?: number
  findLatestConnectionEvent(accountId: string): Promise<WhatsAppEventRecord | null>
}

const ACCOUNT_PATH = /^\/api\/v1\/whatsapp\/accounts\/([^/]+)$/
const ACCOUNT_ACTION_PATH = /^\/api\/v1\/whatsapp\/accounts\/([^/]+)\/(connect|reconnect|stop|status|messages)$/
const MAX_DAILY_SENDS = 30
const MAX_TEXT_LENGTH = 4_096
const MAX_JOB_ATTEMPTS = 5
const MAX_JSON_BYTES = 16 * 1024
const MAX_DISPLAY_NAME_LENGTH = 100
const MAX_PAIRING_PHONE_LENGTH = 32
const MAX_IDEMPOTENCY_LENGTH = 128
const AUTH_ATTEMPT_WINDOW_MS = 300_000

export async function handleWhatsAppApiRequest(
  request: Request,
  context: WhatsAppApiContext,
): Promise<Response> {
  try {
    return await routeWhatsAppApiRequest(request, context)
  } catch {
    return errorResponse("unavailable", "WhatsApp 服务暂时不可用，请稍后重试。", 500)
  }
}

async function routeWhatsAppApiRequest(
  request: Request,
  context: WhatsAppApiContext,
): Promise<Response> {
  const pathname = new URL(request.url).pathname

  if (pathname === "/api/v1/whatsapp/accounts") {
    if (request.method === "GET") {
      const accounts = await context.repository.listAccounts(context.actor)
      return json({ ok: true, accounts: accounts.map((account) => publicAccount(account, context)) })
    }
    if (request.method === "POST") return createAccount(request, context)
    return methodNotAllowed("GET, POST")
  }

  const actionMatch = pathname.match(ACCOUNT_ACTION_PATH)
  if (actionMatch) {
    const accountId = decodedPathSegment(actionMatch[1]!)
    if (!accountId) return notFound()
    const action = actionMatch[2]!
    if (action === "status" && request.method === "GET") return accountStatus(accountId, context)
    if (action === "messages" && request.method === "POST") return acceptManualMessage(accountId, request, context)
    if ((action === "connect" || action === "reconnect" || action === "stop") && request.method === "POST") {
      return enqueueLifecycle(accountId, action, request, context)
    }
    return methodNotAllowed(action === "status" ? "GET" : "POST")
  }

  const accountMatch = pathname.match(ACCOUNT_PATH)
  if (accountMatch) {
    const accountId = decodedPathSegment(accountMatch[1]!)
    if (!accountId) return notFound()
    if (request.method === "GET") {
      const account = await context.repository.findAccount(context.actor, accountId)
      return account ? json({ ok: true, account: publicAccount(account, context) }) : notFound()
    }
    if (request.method === "DELETE") return enqueueLifecycle(accountId, "delete", request, context)
    return methodNotAllowed("GET, DELETE")
  }

  return notFound()
}

async function createAccount(request: Request, context: WhatsAppApiContext): Promise<Response> {
  if (context.actor.role === "admin") return forbidden()
  const body = await jsonObject(request, ["displayName"])
  if (!body) return invalidRequest("WhatsApp 账号信息格式无效。")
  const displayName = optionalString(body.displayName)
  if (displayName === null || displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    return invalidRequest("WhatsApp 账号信息格式无效。")
  }
  const sessionKey = context.randomUUID()
  const credentialId = context.randomUUID()
  const account = await context.repository.createAccount(context.actor, {
    sessionKey,
    credentialStorageKey: `whatsapp/${credentialId}`,
    ...(displayName ? { displayName } : {}),
  })
  return json({ ok: true, account: publicAccount(account, context) }, 201)
}

async function accountStatus(accountId: string, context: WhatsAppApiContext): Promise<Response> {
  const account = await context.repository.findAccount(context.actor, accountId)
  if (!account) return notFound()
  const event = await context.findLatestConnectionEvent(account.id)
  const connectionCode = publicConnectionCode(account, event, context.now(), context.connectionCodeTtlMs)
  return json({
    ok: true,
    status: {
      accountId: account.id,
      status: account.status,
      phoneNumber: account.phoneNumber,
      displayName: account.displayName,
      ownerUserId: account.ownerUserId,
      lastConnectedAt: iso(account.lastConnectedAt),
      lastDisconnectedAt: iso(account.lastDisconnectedAt),
      lastActivityAt: iso(account.lastActivityAt),
      createdAt: account.createdAt.toISOString(),
      updatedAt: account.updatedAt.toISOString(),
      reconnectAllowedAt: iso(account.reconnectAllowedAt),
      error: account.lastError && !connectionCode ? "WhatsApp 连接暂时不可用，请稍后重试。" : null,
      worker: workerHealth(account, context),
      connectionCode,
    },
  })
}

async function enqueueLifecycle(
  accountId: string,
  action: "connect" | "reconnect" | "stop" | "delete",
  request: Request,
  context: WhatsAppApiContext,
): Promise<Response> {
  if (context.actor.role === "admin") return forbidden()

  let payload: Record<string, unknown> = {}
  if (action === "connect") {
    const body = await jsonObject(request, ["pairingPhoneNumber"])
    if (!body) return invalidRequest("WhatsApp 连接信息格式无效。")
    if (body.pairingPhoneNumber !== undefined) {
      if (typeof body.pairingPhoneNumber !== "string"
        || body.pairingPhoneNumber.length > MAX_PAIRING_PHONE_LENGTH) {
        return invalidRequest("WhatsApp 配对手机号格式无效。")
      }
      const pairingPhoneNumber = normalizeInternationalPhone(body.pairingPhoneNumber)
      if (!pairingPhoneNumber) return invalidRequest("WhatsApp 配对手机号格式无效。")
      payload = { pairingPhoneNumber }
    }
  } else if (action !== "delete") {
    const body = await jsonObject(request, [])
    if (!body) return invalidRequest("WhatsApp 操作请求格式无效。")
  }

  const idempotencyKey = lifecycleIdempotencyKey(request, action, context.randomUUID)
  if (!idempotencyKey) return invalidRequest("WhatsApp 幂等键格式无效。")
  const type = action === "stop"
    ? "stop-session"
    : action === "delete"
      ? "delete-session"
      : "start-session"
  const status = action === "connect"
    ? "connecting"
    : action === "reconnect"
      ? "reconnecting"
      : action === "delete"
        ? "deleting"
        : "stopped"
  const availableAt = context.now()
  let accepted: Awaited<ReturnType<WhatsAppApiRepository["acceptLifecycle"]>>
  try {
    accepted = await context.repository.acceptLifecycle({
      actor: context.actor,
      accountId,
      status,
      type,
      payload,
      idempotencyKey,
      availableAt,
      maxAttempts: MAX_JOB_ATTEMPTS,
      ...(type === "start-session"
        ? { authAttemptExpiresAt: new Date(availableAt.getTime() + AUTH_ATTEMPT_WINDOW_MS) }
        : {}),
    })
  } catch (error) {
    if (!(error instanceof WhatsAppLifecycleCooldownError)) throw error
    return json({
      ok: false,
      error: {
        code: "authentication_cooldown",
        message: "WhatsApp authentication is temporarily paused.",
        reconnectAllowedAt: error.reconnectAllowedAt.toISOString(),
      },
    }, 409)
  }
  if (!accepted) return notFound()
  return json({ ok: true, account: publicAccount(accepted.account, context), operation: { status: accepted.job.status } }, 202)
}

async function acceptManualMessage(
  accountId: string,
  request: Request,
  context: WhatsAppApiContext,
): Promise<Response> {
  if (context.actor.role === "admin") return forbidden()
  const account = await context.repository.findAccount(context.actor, accountId)
  if (!account) return notFound()
  if (account.ownerUserId !== context.actor.userId) return notFound()

  const idempotencyKey = requiredIdempotencyKey(request)
  if (!idempotencyKey) return invalidRequest("发送 WhatsApp 消息需要幂等键。")
  const body = await jsonObject(request, ["recipient", "text"])
  if (!body) return invalidRequest("WhatsApp 消息仅支持单个收件人。")
  const recipient = normalizeInternationalPhone(body.recipient)
  const text = normalizedText(body.text)
  if (!recipient || !text) return invalidRequest("WhatsApp 收件人或消息内容无效。")
  if (text.length > MAX_TEXT_LENGTH) return invalidRequest("WhatsApp 消息内容过长。")
  if (dailyLimitReached(account, context.now())) {
    return errorResponse("rate_limited", "该 WhatsApp 账号今日发送额度已用完。", 429)
  }

  const acceptedAt = context.now()
  const accepted = await context.repository.acceptPendingSend({
    accountId: account.id,
    externalChatId: recipient,
    recipientHandle: recipient,
    text,
    idempotencyKey: `manual:${idempotencyKey}`,
    createdAt: acceptedAt,
    availableAt: acceptedAt,
    maxAttempts: MAX_JOB_ATTEMPTS,
  })
  return json({
    ok: true,
    job: { id: accepted.jobId, status: accepted.jobStatus },
    conversation: { id: accepted.conversationId },
    message: { id: accepted.messageId, status: accepted.messageStatus },
  }, accepted.jobStatus === "pending" || accepted.jobStatus === "retryable" ? 202 : 200)
}

function publicAccount(account: WhatsAppAccountRecord, context: WhatsAppApiContext) {
  return {
    id: account.id,
    ownerUserId: account.ownerUserId,
    phoneNumber: account.phoneNumber,
    displayName: account.displayName,
    status: account.status,
    dailyLimit: account.dailyLimit,
    sentToday: account.sentToday,
    lastConnectedAt: iso(account.lastConnectedAt),
    lastDisconnectedAt: iso(account.lastDisconnectedAt),
    lastActivityAt: iso(account.lastActivityAt),
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
    reconnectAllowedAt: iso(account.reconnectAllowedAt),
    error: account.lastError ? "WhatsApp 连接暂时不可用，请稍后重试。" : null,
    worker: workerHealth(account, context),
  }
}

function workerHealth(account: WhatsAppAccountRecord, context: WhatsAppApiContext) {
  return describeWhatsAppWorkerHeartbeat(
    account,
    context.now(),
    context.workerHeartbeatStaleAfterMs ?? 120_000,
  )
}

function publicConnectionCode(
  account: WhatsAppAccountRecord,
  event: WhatsAppEventRecord | null,
  now: Date,
  ttlMs: number,
) {
  const attemptStartedMs = account.authAttemptStartedAt?.getTime() ?? Number.NaN
  const deadlineMs = account.authAttemptExpiresAt?.getTime() ?? Number.NaN
  const eventCreatedMs = event?.createdAt.getTime() ?? Number.NaN
  if ((account.status !== "connecting" && account.status !== "reconnecting")
    || !Number.isFinite(attemptStartedMs)
    || !Number.isFinite(deadlineMs)
    || deadlineMs <= attemptStartedMs
    || deadlineMs <= now.getTime()
    || !event
    || event.accountId !== account.id
    || (event.type !== "qr" && event.type !== "pairing-code")
    || !Number.isFinite(eventCreatedMs)
    || eventCreatedMs < attemptStartedMs
    || !Number.isFinite(ttlMs)
    || ttlMs <= 0) return null
  const expiresAtMs = eventCreatedMs + ttlMs
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) return null
  const expiresAt = new Date(expiresAtMs)
  const key = event.type === "qr" ? "qr" : "code"
  const value = event.payload[key]
  if (typeof value !== "string" || !value.trim()) return null
  return {
    type: event.type,
    value: value.trim(),
    createdAt: event.createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  }
}

async function jsonObject(
  request: Request,
  allowedKeys: readonly string[],
): Promise<Record<string, unknown> | null> {
  if (request.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return null
  }
  const declaredLength = request.headers.get("Content-Length")
  if (declaredLength !== null) {
    const bytes = Number(declaredLength)
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_JSON_BYTES) return null
  }
  try {
    const bytes = await readBoundedBody(request, MAX_JSON_BYTES)
    if (!bytes) return null
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    const body = parsed as Record<string, unknown>
    const allowed = new Set(allowedKeys)
    return Object.keys(body).every((key) => allowed.has(key)) ? body : null
  } catch {
    return null
  }
}

async function readBoundedBody(request: Request, maximumBytes: number): Promise<Uint8Array | null> {
  if (!request.body) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > maximumBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

function normalizeInternationalPhone(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().replace(/[\s()-]/g, "").replace(/^\+/, "")
  return /^[1-9]\d{7,14}$/.test(normalized) ? `+${normalized}` : null
}

function normalizedText(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return normalized || null
}

function optionalString(value: unknown): string | null {
  if (value === undefined) return ""
  if (typeof value !== "string") return null
  return value.trim()
}

function lifecycleIdempotencyKey(
  request: Request,
  action: string,
  randomUUID: () => string,
): string | null {
  const header = request.headers.get("Idempotency-Key")
  const requested = header?.trim()
  if (header !== null && (!requested || requested.length > MAX_IDEMPOTENCY_LENGTH)) return null
  const value = requested ?? randomUUID()
  return `lifecycle:${action}:${value}`
}

function requiredIdempotencyKey(request: Request): string | null {
  const value = request.headers.get("Idempotency-Key")?.trim()
  return value && value.length <= MAX_IDEMPOTENCY_LENGTH ? value : null
}

function dailyLimitReached(account: WhatsAppAccountRecord, now: Date): boolean {
  const today = now.toISOString().slice(0, 10)
  const sentToday = account.sentTodayDate === today ? account.sentToday : 0
  return sentToday >= Math.min(account.dailyLimit, MAX_DAILY_SENDS)
}

function decodedPathSegment(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value).trim()
    return decoded && !decoded.includes("/") ? decoded : null
  } catch {
    return null
  }
}

function iso(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

function notFound(): Response {
  return errorResponse("not_found", "未找到 WhatsApp 账号。", 404)
}

function invalidRequest(message: string): Response {
  return errorResponse("invalid_request", message, 400)
}

function forbidden(): Response {
  return errorResponse("forbidden", "管理员仅可查看 WhatsApp 账号。", 403)
}

function methodNotAllowed(allow: string): Response {
  const response = errorResponse("method_not_allowed", "不支持此 WhatsApp 请求方法。", 405)
  response.headers.set("Allow", allow)
  return response
}

function errorResponse(code: string, message: string, status: number): Response {
  return json({ ok: false, error: { code, message } }, status)
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
