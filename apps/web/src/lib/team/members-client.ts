// Import from the deep subpath (not the package barrel): the @aivoya/contracts
// index re-exports Node-only modules (content-asset-workflow etc. use node:crypto),
// and pulling a schema *value* through the barrel drags node:crypto into the browser
// bundle. The auth/members subpath only imports zod + permissions, so it stays browser-safe.
import {
  memberListSchema,
  memberViewSchema,
  type CreateMemberRequest,
  type MemberView,
  type UpdateMemberRequest,
} from "@aivoya/contracts/auth/members"

// Thin browser client for the canonical team/members API (apps/api, proxied at /api/v1/members).
// Same-origin, so the session cookie rides along automatically — no credentials option needed.

export type MembersResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code?: string; message: string } }

const BASE = "/api/v1/members"

// Map canonical error codes to operator-facing Chinese copy. Unknown codes fall back to
// the raw message so nothing is silently swallowed.
const ERROR_MESSAGES: Record<string, string> = {
  MEMBER_PROVISIONING_UNAVAILABLE: "账号开通服务未配置，暂时无法新增或修改账号。",
  EMAIL_IN_USE: "该邮箱已被其他工作区占用，无法在此创建。",
  MEMBER_NOT_FOUND: "未找到该成员，可能已被移除。",
  CANNOT_SUSPEND_SELF: "无法停用你自己的管理员账号。",
  CANNOT_DEMOTE_SELF: "无法取消你自己的管理员权限。",
  TENANT_ADMIN_ROLE_MISSING: "未找到管理员角色，无法授予管理员权限。",
  VALIDATION_FAILED: "请求内容无效，请检查邮箱、姓名与密码（至少 12 位）。",
  FORBIDDEN: "你没有管理团队成员的权限。",
}

export function listMembers(fetcher: typeof fetch = fetch): Promise<MembersResult<MemberView[]>> {
  return request(BASE, { method: "GET" }, fetcher, (json) => {
    const parsed = memberListSchema.safeParse(json)
    return parsed.success ? parsed.data.members : null
  })
}

export function createMember(
  input: CreateMemberRequest,
  fetcher: typeof fetch = fetch,
): Promise<MembersResult<MemberView>> {
  return request(
    BASE,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    fetcher,
    parseMember,
  )
}

export function updateMember(
  membershipId: string,
  input: UpdateMemberRequest,
  fetcher: typeof fetch = fetch,
): Promise<MembersResult<MemberView>> {
  return request(
    `${BASE}/${encodeURIComponent(membershipId)}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    fetcher,
    parseMember,
  )
}

function parseMember(json: unknown): MemberView | null {
  const parsed = memberViewSchema.safeParse(json)
  return parsed.success ? parsed.data : null
}

async function request<T>(
  path: string,
  init: RequestInit,
  fetcher: typeof fetch,
  extract: (json: unknown) => T | null,
): Promise<MembersResult<T>> {
  let response: Response
  try {
    response = await fetcher(path, init)
  } catch {
    return { ok: false, error: { message: "无法连接团队权限服务，请确认服务正在运行后重试。" } }
  }

  let json: unknown = null
  try {
    json = await response.json()
  } catch {
    json = null
  }

  if (!response.ok) {
    const code = extractCode(json)
    return {
      ok: false,
      error: {
        code,
        message: (code && ERROR_MESSAGES[code]) || extractMessage(json) || `请求失败（${response.status}）。`,
      },
    }
  }

  const data = extract(json)
  if (data === null) {
    return { ok: false, error: { message: "团队权限服务返回了无法识别的数据。" } }
  }
  return { ok: true, data }
}

function extractCode(json: unknown): string | undefined {
  if (json && typeof json === "object" && "code" in json) {
    const code = (json as { code?: unknown }).code
    if (typeof code === "string") return code
  }
  return undefined
}

function extractMessage(json: unknown): string | undefined {
  if (json && typeof json === "object" && "message" in json) {
    const message = (json as { message?: unknown }).message
    if (typeof message === "string") return message
  }
  return undefined
}
