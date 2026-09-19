// Customer Groups API (checklist task 8). Groups are PRIVATE to their creator: every route is
// scoped to the resolved actor's (tenantId, userId), so one salesperson never sees or mutates
// another's groups. Mirrors the request-handler + repository shape of crm/crm-api.ts.

export interface CustomerGroupSummary {
  id: string
  name: string
  memberCount: number
}

export type CustomerGroupErrorCode = "not_found" | "duplicate" | "invalid"

export class CustomerGroupError extends Error {
  readonly code: CustomerGroupErrorCode
  constructor(code: CustomerGroupErrorCode, message: string) {
    super(message)
    this.name = "CustomerGroupError"
    this.code = code
  }
}

export interface CustomerGroupRepository {
  /** Groups owned by this user, most-recently-updated first, each with its current member count. */
  listGroups(tenantId: string, userId: string): Promise<CustomerGroupSummary[]>
  /** Create a named group for this user. Throws `duplicate` when the name already exists. */
  createGroup(input: { tenantId: string; userId: string; name: string }): Promise<CustomerGroupSummary>
  /** Add leads to one of the user's groups (idempotent). Throws `not_found` if the group isn't theirs. */
  addMembers(input: {
    tenantId: string
    userId: string
    groupId: string
    leadIds: readonly string[]
  }): Promise<CustomerGroupSummary>
  /** Remove a single lead from one of the user's groups (idempotent). */
  removeMember(input: {
    tenantId: string
    userId: string
    groupId: string
    leadId: string
  }): Promise<CustomerGroupSummary>
  /** Rename one of the user's groups. Throws `duplicate` when the new name is taken, `not_found` if not theirs. */
  renameGroup(input: {
    tenantId: string
    userId: string
    groupId: string
    name: string
  }): Promise<CustomerGroupSummary>
  /**
   * Delete one of the user's groups along with its membership rows.
   * Only the grouping is removed — the leads themselves stay in the customer library.
   */
  deleteGroup(input: { tenantId: string; userId: string; groupId: string }): Promise<void>
}

export interface CustomerGroupsApiContext {
  tenantId: string
  userId: string
  repository: CustomerGroupRepository
}

const GROUPS_PATH = "/api/v1/customer-groups"
const MEMBERS_PATH = /^\/api\/v1\/customer-groups\/([^/]+)\/members(?:\/([^/]+))?$/
/** 单个分组：PATCH 改名、DELETE 删组。此前只有集合路径与成员路径，改名/删除无处可去。 */
const GROUP_PATH = /^\/api\/v1\/customer-groups\/([^/]+)$/
const MAX_NAME_LENGTH = 120
const MAX_LEADS_PER_CALL = 1000

export function isCustomerGroupsApiPath(pathname: string): boolean {
  return pathname === GROUPS_PATH || GROUP_PATH.test(pathname) || MEMBERS_PATH.test(pathname)
}

export async function handleCustomerGroupsApiRequest(
  request: Request,
  context: CustomerGroupsApiContext,
): Promise<Response> {
  const pathname = new URL(request.url).pathname
  try {
    if (pathname === GROUPS_PATH) {
      if (request.method === "GET") {
        return json({ ok: true, groups: await context.repository.listGroups(context.tenantId, context.userId) })
      }
      if (request.method === "POST") {
        const name = await groupName(request)
        if (!name) return invalidRequest()
        return json({
          ok: true,
          group: await context.repository.createGroup({ tenantId: context.tenantId, userId: context.userId, name }),
        }, 201)
      }
      return methodNotAllowed()
    }

    const single = singleGroupRoute(pathname)
    if (single) {
      if (request.method === "PATCH") {
        const name = await groupName(request)
        if (!name) return invalidRequest()
        return json({
          ok: true,
          group: await context.repository.renameGroup({
            tenantId: context.tenantId,
            userId: context.userId,
            groupId: single.groupId,
            name,
          }),
        })
      }
      if (request.method === "DELETE") {
        // 只解除分组关系，线索本身留在客户库——所以这里不叫「删除客户」。
        await context.repository.deleteGroup({
          tenantId: context.tenantId,
          userId: context.userId,
          groupId: single.groupId,
        })
        return json({ ok: true })
      }
      return methodNotAllowed()
    }

    const route = membersRoute(pathname)
    if (!route) return apiError(404, "not_found", "未找到该接口。")

    if (route.leadId === undefined && request.method === "POST") {
      const leadIds = await leadIdList(request)
      if (!leadIds) return invalidRequest()
      return json({
        ok: true,
        group: await context.repository.addMembers({
          tenantId: context.tenantId,
          userId: context.userId,
          groupId: route.groupId,
          leadIds,
        }),
      })
    }

    if (route.leadId !== undefined && request.method === "DELETE") {
      return json({
        ok: true,
        group: await context.repository.removeMember({
          tenantId: context.tenantId,
          userId: context.userId,
          groupId: route.groupId,
          leadId: route.leadId,
        }),
      })
    }

    return methodNotAllowed()
  } catch (error) {
    if (error instanceof CustomerGroupError) return groupError(error.code)
    return apiError(503, "service_unavailable", "客户分组服务暂时不可用，请稍后重试。")
  }
}

async function groupName(request: Request): Promise<string | null> {
  const body = await readJson(request)
  if (!body || typeof body !== "object") return null
  const raw = (body as { name?: unknown }).name
  if (typeof raw !== "string") return null
  const name = raw.trim()
  return name && name.length <= MAX_NAME_LENGTH ? name : null
}

async function leadIdList(request: Request): Promise<string[] | null> {
  const body = await readJson(request)
  if (!body || typeof body !== "object") return null
  const raw = (body as { leadIds?: unknown }).leadIds
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  for (const value of raw) {
    if (typeof value !== "string") return null
    const id = value.trim()
    if (!id || id.length > 256) return null
    seen.add(id)
  }
  if (seen.size === 0 || seen.size > MAX_LEADS_PER_CALL) return null
  return [...seen]
}

function singleGroupRoute(pathname: string): { groupId: string } | null {
  const match = GROUP_PATH.exec(pathname)
  if (!match) return null
  try {
    const groupId = decodeURIComponent(match[1]).trim()
    if (!groupId || groupId.length > 256) return null
    return { groupId }
  } catch {
    return null
  }
}

function membersRoute(pathname: string): { groupId: string; leadId?: string } | null {
  const match = MEMBERS_PATH.exec(pathname)
  if (!match) return null
  try {
    const groupId = decodeURIComponent(match[1]).trim()
    if (!groupId || groupId.length > 256) return null
    if (match[2] === undefined) return { groupId }
    const leadId = decodeURIComponent(match[2]).trim()
    if (!leadId || leadId.length > 256) return null
    return { groupId, leadId }
  } catch {
    return null
  }
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return null
  }
}

function groupError(code: CustomerGroupErrorCode): Response {
  if (code === "not_found") return apiError(404, "group_not_found", "未找到该客户分组。")
  if (code === "duplicate") return apiError(409, "group_duplicate", "已存在同名的客户分组。")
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
