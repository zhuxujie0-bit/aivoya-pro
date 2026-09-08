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
import {
  inviteListSchema,
  inviteViewSchema,
  type CreateInviteRequest,
  type InvitePending,
  type InviteView,
} from "@aivoya/contracts/auth/invites"
import type { TranslationKey, TranslationVars } from "@/i18n/types"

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
  INVITE_NOT_FOUND: "未找到该邀请，可能已被撤销或已过期。",
  INVITE_EMAIL_IN_USE: "该邮箱已被工作区占用，无法再次邀请。",
  INVITE_ALREADY_ACCEPTED: "该邀请已被接受。",
}

const ERROR_MESSAGE_KEYS: Record<string, TranslationKey> = {
  MEMBER_PROVISIONING_UNAVAILABLE: "settings.team.error.provisioningUnavailable",
  EMAIL_IN_USE: "settings.team.error.emailInUse",
  MEMBER_NOT_FOUND: "settings.team.error.memberNotFound",
  CANNOT_SUSPEND_SELF: "settings.team.error.cannotSuspendSelf",
  CANNOT_DEMOTE_SELF: "settings.team.error.cannotDemoteSelf",
  TENANT_ADMIN_ROLE_MISSING: "settings.team.error.adminRoleMissing",
  VALIDATION_FAILED: "settings.team.error.validationFailed",
  FORBIDDEN: "settings.team.error.forbidden",
  INVITE_NOT_FOUND: "settings.team.error.inviteNotFound",
  INVITE_EMAIL_IN_USE: "settings.team.error.inviteEmailInUse",
  INVITE_ALREADY_ACCEPTED: "settings.team.error.inviteAlreadyAccepted",
}

interface MemberErrorCopy { key: TranslationKey; vars?: TranslationVars }
// Sidecar metadata marks only errors authored by this client. Public response objects,
// Error.message, and server messages retain their existing values and serialization.
const localErrorCopy = new WeakMap<object, MemberErrorCopy>()

export function getMemberErrorCopy(error: unknown): MemberErrorCopy | undefined {
  return error !== null && typeof error === "object" ? localErrorCopy.get(error) : undefined
}

function markLocalError<T extends object>(error: T, copy: MemberErrorCopy): T {
  localErrorCopy.set(error, copy)
  return error
}

function memberRequestError(error: { message: string }): Error {
  const thrown = new Error(error.message)
  const copy = getMemberErrorCopy(error)
  return copy ? markLocalError(thrown, copy) : thrown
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

/**
 * 团队邀请 —— 复用同一个 request 助手与中文错误映射。
 * 与成员接口不同，这些函数把结果拆包为「成功即返回值 / 失败即 throw Error(message)」，
 * 方便对话框直接 try/catch。acceptUrl 仅在 createInvite 的响应里返回一次（见 contracts）。
 */
export async function createInvite(
  input: CreateInviteRequest,
  fetcher: typeof fetch = fetch,
): Promise<InviteView> {
  const result = await request<InviteView>(
    `${BASE}/invites`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    fetcher,
    (json) => {
      const parsed = inviteViewSchema.safeParse(json)
      return parsed.success ? parsed.data : null
    },
  )
  if (!result.ok) throw memberRequestError(result.error)
  return result.data
}

export async function listInvites(fetcher: typeof fetch = fetch): Promise<InvitePending[]> {
  const result = await request<InvitePending[]>(
    `${BASE}/invites`,
    { method: "GET" },
    fetcher,
    (json) => {
      const parsed = inviteListSchema.safeParse(json)
      return parsed.success ? parsed.data.invites : null
    },
  )
  if (!result.ok) throw memberRequestError(result.error)
  return result.data
}

/**
 * 管理员为忘记密码的成员生成一条「重置密码」链接（保留其原有角色/权限，并使旧会话失效）。
 * 与 createInvite 一样返回一次性 acceptUrl，成员打开后自行设置新密码即可重新登录。
 */
export async function resetMemberPassword(
  membershipId: string,
  fetcher: typeof fetch = fetch,
): Promise<InviteView> {
  const result = await request<InviteView>(
    `${BASE}/${encodeURIComponent(membershipId)}/reset-password`,
    { method: "POST" },
    fetcher,
    (json) => {
      const parsed = inviteViewSchema.safeParse(json)
      return parsed.success ? parsed.data : null
    },
  )
  if (!result.ok) throw memberRequestError(result.error)
  return result.data
}

export async function revokeInvite(id: string, fetcher: typeof fetch = fetch): Promise<void> {
  const result = await request<true>(
    `${BASE}/invites/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    fetcher,
    // 204 无正文：json() 失败会得到 null，视为成功。
    () => true,
  )
  if (!result.ok) throw memberRequestError(result.error)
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
    return { ok: false, error: markLocalError({ message: "无法连接团队权限服务，请确认服务正在运行后重试。" }, { key: "settings.team.error.connection" }) }
  }

  let json: unknown = null
  try {
    json = await response.json()
  } catch {
    json = null
  }

  if (!response.ok) {
    const code = extractCode(json)
    const mapped = Boolean(code && Object.hasOwn(ERROR_MESSAGES, code))
    const sourceMessage = extractMessage(json)
    const error = {
      code,
      message: (mapped ? ERROR_MESSAGES[code!] : undefined) || sourceMessage || `请求失败（${response.status}）。`,
    }
    if (mapped) markLocalError(error, { key: ERROR_MESSAGE_KEYS[code!] })
    else if (!sourceMessage) markLocalError(error, { key: "settings.team.error.requestFailed", vars: { status: response.status } })
    return { ok: false, error }
  }

  const data = extract(json)
  if (data === null) {
    return { ok: false, error: markLocalError({ message: "团队权限服务返回了无法识别的数据。" }, { key: "settings.team.error.malformed" }) }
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
