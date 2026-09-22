// Workspace session — who is currently signed in and what they can do.
//
// The login screen resolves the entered email into a session: the workspace
// owner (an admin holding every function) or one of the admin's sub-accounts
// (a member holding only its granted functions). The session is persisted so
// the rest of the app — notably the Team settings section — can gate admin-only
// actions such as creating sub-accounts and assigning functions.

import {
  allFunctionIds,
  normalizeEmail,
  sanitizeGrantedFunctions,
  type WorkspaceFunctionId,
  type WorkspaceRole,
} from "./workspace-access"
import { findActiveSubAccountByEmail, type TeamStorage } from "./sub-account-store"
import { findRegisteredAccount, type RegisteredAccount } from "./account-registry"
import { invalidateResourceCache } from '@/lib/cache/resource-cache'

export const SESSION_STORAGE_KEY = "aivoya.team.session.v1"

/**
 * Fired on `window` whenever setSession/clearSession mutate the persisted
 * session, so `useWorkspaceSession` re-reads it without a page reload.
 * (The browser's `storage` event only fires in OTHER tabs.)
 */
export const SESSION_CHANGE_EVENT = "aivoya:workspace-session"

function notifySessionChange(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_CHANGE_EVENT))
}

/** How a session was established. Enterprise SSO providers sign in as the admin. */
export type AuthMethod = "password" | "wecom" | "dingtalk"
export type EnterpriseProvider = Exclude<AuthMethod, "password">

export const ENTERPRISE_PROVIDERS: readonly { id: EnterpriseProvider; label: string }[] = [
  { id: "wecom", label: "企业微信" },
  { id: "dingtalk", label: "钉钉" },
]

export interface WorkspaceSession {
  userId: string
  email: string
  displayName: string
  role: WorkspaceRole
  functions: WorkspaceFunctionId[]
  authMethod?: AuthMethod
  tenantName?: string
  /** Stable subscription identity for localized standard plan labels. */
  planKey?: string
  /** Current plan display name (e.g. 团队版), derived from /me subscription. */
  planName?: string
}

/** Session for a self-registered account — admin of its own workspace. */
export function registeredAccountSession(account: RegisteredAccount): WorkspaceSession {
  return {
    userId: account.id,
    email: account.email,
    displayName: account.displayName,
    role: "admin",
    functions: allFunctionIds(),
  }
}

function getBrowserStorage(): TeamStorage | null {
  if (typeof window === "undefined") return null
  return window.localStorage
}

/**
 * Resolve a locally registered email into a session. Production login is built
 * exclusively from GET /me via sessionFromMe; there is no hard-coded owner.
 */
export function resolveLogin(
  email: string,
  storage: TeamStorage | null = getBrowserStorage(),
): WorkspaceSession | null {
  const normalized = normalizeEmail(email)
  if (!normalized) return null
  const registered = findRegisteredAccount(normalized, storage)
  if (registered) return registeredAccountSession(registered)

  const subAccount = findActiveSubAccountByEmail(normalized, storage)
  if (!subAccount) return null
  return {
    userId: subAccount.id,
    email: subAccount.email,
    displayName: subAccount.displayName,
    role: "member",
    functions: sanitizeGrantedFunctions(subAccount.functions),
  }
}

export function setSession(session: WorkspaceSession, storage: TeamStorage | null = getBrowserStorage()): void {
  storage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
  notifySessionChange()
}

export function clearSession(storage: TeamStorage | null = getBrowserStorage()): void {
  // 先丢掉跨路由存活的资源缓存，再清会话。那份缓存装的是当前租户的业务数据，
  // 留着的话下一个账号登录进来会有一瞬间看到上一个租户的列表（随后才被后台刷新覆盖）——
  // 那一瞬间是真实的越权展示，不能靠"反正马上会变"糊弄过去。见 lib/cache/resource-cache.ts。
  invalidateResourceCache()
  if (!storage) return
  if (storage.removeItem) storage.removeItem(SESSION_STORAGE_KEY)
  else storage.setItem(SESSION_STORAGE_KEY, '')
  notifySessionChange()
}

export function getSession(storage: TeamStorage | null = getBrowserStorage()): WorkspaceSession | null {
  const raw = storage?.getItem(SESSION_STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceSession>
    if (
      typeof parsed?.userId !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.displayName !== "string" ||
      (parsed.role !== "admin" && parsed.role !== "member") ||
      !Array.isArray(parsed.functions)
    ) {
      return null
    }
    const authMethod =
      parsed.authMethod === "password" || parsed.authMethod === "wecom" || parsed.authMethod === "dingtalk"
        ? parsed.authMethod
        : undefined
    const tenantName = typeof parsed.tenantName === "string" && parsed.tenantName.trim()
      ? parsed.tenantName.trim()
      : undefined
    const planName = typeof parsed.planName === "string" && parsed.planName.trim()
      ? parsed.planName.trim()
      : undefined
    const planKey = typeof parsed.planKey === "string" && parsed.planKey
      ? parsed.planKey
      : undefined
    return {
      userId: parsed.userId,
      email: parsed.email,
      displayName: parsed.displayName,
      role: parsed.role,
      functions:
        parsed.role === "admin"
          ? allFunctionIds()
          : sanitizeGrantedFunctions(parsed.functions as WorkspaceFunctionId[]),
      ...(authMethod ? { authMethod } : {}),
      ...(tenantName ? { tenantName } : {}),
      ...(planKey ? { planKey } : {}),
      ...(planName ? { planName } : {}),
    }
  } catch {
    return null
  }
}

export function isAdminSession(session: WorkspaceSession | null): boolean {
  return session?.role === "admin"
}

export function sessionHasFunction(session: WorkspaceSession | null, id: WorkspaceFunctionId): boolean {
  if (!session) return false
  if (session.role === "admin") return true
  return session.functions.includes(id)
}
