export type WorkspaceMemberRole = "admin" | "member"
export type WorkspaceMemberStatus = "active" | "inactive"

export interface WorkspaceMemberDto {
  id: string
  email: string
  displayName: string
  role: WorkspaceMemberRole
  status: WorkspaceMemberStatus
  createdAt: string
}

export interface QuoteTaskDto {
  id: string
  leadId: string
  ownerMemberId: string | null
  sourceConversationId: string | null
  status: "open" | "in_progress" | "completed" | "cancelled"
  dueAt: string | null
  requestedProducts: string[]
  notes: string
  createdAt: string
  updatedAt: string
}

export interface Customer360Dto {
  dataWindow: {
    limits: {
      conversations: number
      messages: number
      attachments: number
    }
    truncated: {
      conversations: boolean
      messages: boolean
      attachments: boolean
    }
  }
  lead: {
    id: string
    stage: string
    verificationStatus: string
    owner: WorkspaceMemberDto | null
    currentScore: {
      credibility: number | null
      maturity: number | null
      priority: number | null
      conversionProbability: number | null
      conversionState: "uncalibrated" | "calibrated"
      updatedAt: string | null
    }
  }
  company: {
    id: string
    name: string
    domain: string | null
    website: string | null
    phone: string | null
    address: string | null
    country: string | null
    state: string | null
    city: string | null
    verificationStatus: string
  }
  contact: {
    id: string
    fullName: string
    title: string | null
    email: string | null
    phone: string | null
    verificationStatus: string
  } | null
  scoreHistory: Array<{
    id: string
    credibility: number | null
    maturity: number | null
    priority: number | null
    conversionProbability: number | null
    conversionState: "uncalibrated" | "calibrated"
    trigger: string
    evidenceReferences: unknown
    reasons: unknown
    warnings: unknown
    createdAt: string
  }>
  semanticAnalyses: Array<{
    id: string
    trigger: string
    signals: unknown
    evidenceReferences: unknown
    warnings: unknown
    createdAt: string
  }>
  conversations: Array<{
    id: string
    subject: string
    channel: string
    salesCategory: string | null
    lastMessageAt: string
    messages: Array<{
      id: string
      direction: string
      summary: string
      createdAt: string
      attachments: Array<{ name: string; mimeType: string; size: number }>
    }>
  }>
  quoteTasks: QuoteTaskDto[]
  assignmentHistory: Array<{
    id: string
    assignee: WorkspaceMemberDto
    previousOwnerMemberId: string | null
    reason: string
    createdAt: string
  }>
  stageHistory: Array<{
    id: string
    fromStage: string
    toStage: string
    reason: string
    changedAt: string
  }>
  verificationHistory: Array<{
    id: string
    providerId: string
    channel: string
    status: string
    capturedAt: string
  }>
  touches: Array<{
    id: string
    channel: string
    type: string
    createdAt: string
  }>
}

export interface CrmActionRepository {
  customer360(tenantId: string, leadId: string): Promise<Customer360Dto>
  listWorkspaceMembers(tenantId: string): Promise<WorkspaceMemberDto[]>
  createWorkspaceMember(input: {
    tenantId: string
    email: string
    displayName: string
    role: WorkspaceMemberRole
    userId?: string | null
  }): Promise<WorkspaceMemberDto>
  createQuoteTask(input: {
    tenantId: string
    leadId: string
    ownerMemberId: string | null
    sourceConversationId: string | null
    requestedProducts: string[]
    dueAt: Date | null
    notes: string
    idempotencyKey: string
  }): Promise<QuoteTaskDto>
  assignOwner(input: {
    tenantId: string
    leadId: string
    ownerMemberId: string
    reason: string
    actorMemberId: string | null
    idempotencyKey: string
  }): Promise<{
    leadId: string
    owner: WorkspaceMemberDto
    assignmentId: string | null
  }>
  rescore(input: {
    tenantId: string
    leadId: string
    actorMemberId: string | null
    idempotencyKey: string
  }): Promise<{ leadId: string; jobId: string; status: string }>
}

export interface CrmApiContext {
  tenantId: string
  actorMemberId: string | null
  /**
   * Resolved actor role. Required — an optional role let callers omit it and slip
   * past the admin gates below, which is exactly how unauthenticated requests used
   * to reach this handler. The caller must authenticate first and pass a real role.
   */
  actorRole: "admin" | "sales" | "viewer"
  repository: CrmActionRepository
}

export type CrmRepositoryErrorCode =
  | "not_found"
  | "member_not_found"
  | "member_inactive"
  | "conversation_not_found"
  | "conflict"
  | "idempotency_conflict"
  | "invalid_request"

export class CrmRepositoryError extends Error {
  readonly code: CrmRepositoryErrorCode

  constructor(code: CrmRepositoryErrorCode, message: string) {
    super(message)
    this.name = "CrmRepositoryError"
    this.code = code
  }
}

export function isCrmApiPath(pathname: string): boolean {
  if (pathname === "/api/v1/workspace-members") return true
  return /^\/api\/v1\/leads\/[^/]+\/(customer-360|quote-tasks|owner|rescore)$/.test(pathname)
}

export async function handleCrmApiRequest(
  request: Request,
  context: CrmApiContext,
): Promise<Response> {
  const pathname = new URL(request.url).pathname
  try {
    if (pathname === "/api/v1/workspace-members") {
      // Admin-only: the member roster backs 系统设置·团队 and the lead-assign
      // dialog, both admin surfaces. Sales accounts never need the full list.
      if (context.actorRole !== "admin") {
        return apiError(403, "forbidden", "仅管理员可管理团队成员。")
      }
      if (request.method === "GET") {
        return json({
          ok: true,
          members: await context.repository.listWorkspaceMembers(context.tenantId),
        })
      }
      if (request.method === "POST") {
        const input = await memberInput(request)
        if (!input) return invalidRequest()
        return json({
          ok: true,
          member: await context.repository.createWorkspaceMember({
            tenantId: context.tenantId,
            ...input,
          }),
        }, 201)
      }
      return methodNotAllowed()
    }

    const route = leadRoute(pathname)
    if (!route) return apiError(404, "not_found", "未找到该接口。")
    if (route.action === "customer-360" && request.method === "GET") {
      return json({
        ok: true,
        customer360: await context.repository.customer360(context.tenantId, route.leadId),
      })
    }
    if (route.action === "quote-tasks" && request.method === "POST") {
      const key = idempotencyKey(request)
      const input = await quoteInput(request)
      if (!key || !input) return invalidRequest()
      return json({
        ok: true,
        quoteTask: await context.repository.createQuoteTask({
          tenantId: context.tenantId,
          leadId: route.leadId,
          ...input,
          idempotencyKey: key,
        }),
      }, 201)
    }
    if (route.action === "owner" && request.method === "PUT") {
      // Only admins may reassign lead ownership. Sales accounts work their own scoped pool.
      if (context.actorRole !== "admin") {
        return apiError(403, "forbidden", "仅管理员可分配线索归属。")
      }
      const key = idempotencyKey(request)
      const input = await ownerInput(request)
      if (!key || !input) return invalidRequest()
      return json({
        ok: true,
        assignment: await context.repository.assignOwner({
          tenantId: context.tenantId,
          leadId: route.leadId,
          actorMemberId: context.actorMemberId,
          ...input,
          idempotencyKey: key,
        }),
      })
    }
    if (route.action === "rescore" && request.method === "POST") {
      const key = idempotencyKey(request)
      if (!key) return invalidRequest()
      return json({
        ok: true,
        scoreJob: await context.repository.rescore({
          tenantId: context.tenantId,
          leadId: route.leadId,
          actorMemberId: context.actorMemberId,
          idempotencyKey: key,
        }),
      }, 202)
    }
    return methodNotAllowed()
  } catch (error) {
    if (error instanceof CrmRepositoryError) return repositoryError(error.code)
    return apiError(503, "service_unavailable", "客户管理服务暂时不可用，请稍后重试。")
  }
}

async function memberInput(request: Request): Promise<{
  email: string
  displayName: string
  role: WorkspaceMemberRole
  userId: string | null
} | null> {
  const body = await recordBody(request)
  if (!body) return null
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : ""
  const role = body.role === undefined
    ? "member"
    : body.role === "admin" || body.role === "member"
      ? body.role
      : null
  const userId = body.userId === undefined || body.userId === null || body.userId === ""
    ? null
    : typeof body.userId === "string" && body.userId.trim().length > 0 && body.userId.trim().length <= 64
      ? body.userId.trim()
      : undefined
  if (
    role === null
    || userId === undefined
    || email.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !displayName
    || displayName.length > 120
  ) return null
  return { email, displayName, role, userId }
}

async function quoteInput(request: Request): Promise<{
  ownerMemberId: string | null
  sourceConversationId: string | null
  requestedProducts: string[]
  dueAt: Date | null
  notes: string
} | null> {
  const body = await recordBody(request)
  if (!body || !Array.isArray(body.requestedProducts)) return null
  if (body.requestedProducts.length < 1 || body.requestedProducts.length > 20) return null
  const products: string[] = []
  const seen = new Set<string>()
  for (const value of body.requestedProducts) {
    if (typeof value !== "string") return null
    const product = value.trim()
    if (!product || product.length > 120) return null
    const normalized = product.toLowerCase()
    if (!seen.has(normalized)) {
      seen.add(normalized)
      products.push(product)
    }
  }
  if (!products.length) return null
  const ownerMemberId = optionalId(body.ownerMemberId)
  const sourceConversationId = optionalId(body.sourceConversationId)
  if (ownerMemberId === undefined || sourceConversationId === undefined) return null
  const notes = body.notes === undefined ? "" : typeof body.notes === "string" ? body.notes.trim() : null
  if (notes === null || notes.length > 2_000) return null
  let dueAt: Date | null = null
  if (body.dueAt !== undefined && body.dueAt !== null && body.dueAt !== "") {
    if (typeof body.dueAt !== "string") return null
    dueAt = parseStrictRfc3339(body.dueAt)
    if (!dueAt) return null
  }
  return { ownerMemberId, sourceConversationId, requestedProducts: products, dueAt, notes }
}

const RFC3339_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/

function parseStrictRfc3339(value: string): Date | null {
  const match = RFC3339_TIMESTAMP.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const millisecond = Number((match[7] ?? "").padEnd(3, "0") || "0")
  const offsetHour = Number(match[10] ?? "0")
  const offsetMinute = Number(match[11] ?? "0")
  if (
    month < 1 || month > 12
    || day < 1 || day > 31
    || hour > 23
    || minute > 59
    || second > 59
    || offsetHour > 23
    || offsetMinute > 59
  ) return null

  const wallClock = new Date(0)
  wallClock.setUTCFullYear(year, month - 1, day)
  wallClock.setUTCHours(hour, minute, second, millisecond)
  if (
    wallClock.getUTCFullYear() !== year
    || wallClock.getUTCMonth() !== month - 1
    || wallClock.getUTCDate() !== day
    || wallClock.getUTCHours() !== hour
    || wallClock.getUTCMinutes() !== minute
    || wallClock.getUTCSeconds() !== second
    || wallClock.getUTCMilliseconds() !== millisecond
  ) return null

  const offsetDirection = match[9] === "-" ? -1 : 1
  const offsetMs = match[8] === "Z"
    ? 0
    : offsetDirection * (offsetHour * 60 + offsetMinute) * 60_000
  const expectedTime = wallClock.getTime() - offsetMs
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) && parsed.getTime() === expectedTime ? parsed : null
}

async function ownerInput(request: Request): Promise<{
  ownerMemberId: string
  reason: string
} | null> {
  const body = await recordBody(request)
  if (!body || typeof body.ownerMemberId !== "string") return null
  const ownerMemberId = body.ownerMemberId.trim()
  const reason = body.reason === undefined ? "manual_assignment" : typeof body.reason === "string"
    ? body.reason.trim()
    : null
  if (!ownerMemberId || ownerMemberId.length > 256 || reason === null || !reason || reason.length > 500) {
    return null
  }
  return { ownerMemberId, reason }
}

async function recordBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value = await request.json()
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function optionalId(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  if (typeof value !== "string") return undefined
  const normalized = value.trim()
  return normalized && normalized.length <= 256 ? normalized : undefined
}

function idempotencyKey(request: Request): string | null {
  const value = request.headers.get("Idempotency-Key")?.trim() ?? ""
  return value && value.length <= 256 && /^[A-Za-z0-9._:-]+$/.test(value) ? value : null
}

function leadRoute(pathname: string): {
  leadId: string
  action: "customer-360" | "quote-tasks" | "owner" | "rescore"
} | null {
  const match = /^\/api\/v1\/leads\/([^/]+)\/(customer-360|quote-tasks|owner|rescore)$/.exec(pathname)
  if (!match) return null
  try {
    const leadId = decodeURIComponent(match[1]).trim()
    return leadId && leadId.length <= 256
      ? { leadId, action: match[2] as "customer-360" | "quote-tasks" | "owner" | "rescore" }
      : null
  } catch {
    return null
  }
}

function repositoryError(code: CrmRepositoryErrorCode): Response {
  if (code === "not_found") return apiError(404, "lead_not_found", "未找到该客户线索。")
  if (code === "member_not_found") return apiError(404, "member_not_found", "未找到该工作区成员。")
  if (code === "conversation_not_found") return apiError(404, "conversation_not_found", "未找到该邮件会话。")
  if (code === "member_inactive") return apiError(409, "member_inactive", "该工作区成员当前不可分配。")
  if (code === "conflict") return apiError(409, "conflict", "客户记录已发生变化，请刷新后重试。")
  if (code === "idempotency_conflict") {
    return apiError(409, "idempotency_conflict", "重复操作与原请求不一致。")
  }
  return invalidRequest()
}

function invalidRequest(): Response {
  return apiError(400, "invalid_request", "请求内容无效。")
}

function methodNotAllowed(): Response {
  return apiError(405, "method_not_allowed", "该请求方法不受支持。")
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
