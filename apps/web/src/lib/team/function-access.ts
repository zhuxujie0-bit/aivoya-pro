// Route-level function gating — maps SPA paths to the workspace function that
// grants access, and answers "can this session open this path?".
//
// Policy:
// - No session (not signed in / development flows without a session) → allow all;
//   real enforcement lives server-side, this layer only shapes the UI.
// - Admin sessions → allow all.
// - Member sessions → only paths whose function is granted, plus the always-on
//   pages (增长工作台 and 系统设置, which self-render read-only for members).
//
// Pure module (no storage, no React) so the policy is unit-testable.

import type { WorkspaceFunctionId } from "@aivoya/contracts"
// Deep subpath on purpose — the contracts barrel drags node:crypto into the browser bundle.
import { functionsForPermissions } from "@aivoya/contracts/auth/members"
import type { WorkspaceSession } from "./session"
import { allFunctionIds, sanitizeGrantedFunctions } from "./workspace-access"

/** First path segment → required function. Absent = always accessible. */
const PATH_FUNCTIONS: readonly { prefix: string; fn: WorkspaceFunctionId }[] = [
  // 产品资料库与内容资产是两个模块，分别授权：进产品资料库要 products 功能（含写入），
  // 内容资产要 content 功能（只读产品档案）。
  { prefix: "/products", fn: "products" },
  { prefix: "/content", fn: "content" },
  { prefix: "/search", fn: "discovery" },
  { prefix: "/leads", fn: "leads" },
  { prefix: "/campaigns", fn: "campaigns" },
  { prefix: "/inbox", fn: "inbox" },
  { prefix: "/analytics", fn: "analytics" },
  // AI Agent 中心管理触达授权队列，跟触达活动同一职能。
  { prefix: "/agents", fn: "campaigns" },
  // 价格与套餐是购买/升级（花钱）决策，归入 admin-only 的 billing 职能：
  // 管理员可见并可升级/购买，普通成员看不到价目表（他们只需在设置里看只读额度）。
  { prefix: "/pricing", fn: "billing" },
]

/** The function a path requires, or null when the path is always accessible. */
export function requiredFunctionForPath(pathname: string): WorkspaceFunctionId | null {
  const match = PATH_FUNCTIONS.find(
    ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
  return match?.fn ?? null
}

/** Whether the session holds a function. Null session and admins hold everything. */
export function sessionHasFunction(
  session: Pick<WorkspaceSession, "role" | "functions"> | null,
  fn: WorkspaceFunctionId,
): boolean {
  if (!session || session.role === "admin") return true
  return session.functions.includes(fn)
}

/** Whether the session may open a path. */
export function canAccessPath(
  session: Pick<WorkspaceSession, "role" | "functions"> | null,
  pathname: string,
): boolean {
  const fn = requiredFunctionForPath(pathname)
  return fn === null || sessionHasFunction(session, fn)
}

/** The shape of GET /api/v1/me this module consumes. */
export interface MeSnapshot {
  user: { id: string; email: string; displayName: string }
  tenant?: { name: string }
  membership: { roles: string[] }
  permissions?: string[]
  subscription?: { planKey?: string; planName: string; endsAt: string | null } | null
}

/**
 * Build the SPA session from a /me response. Verified system administrators and
 * tenant admin roles have full workspace UI access; everyone else gets the
 * functions their real permission keys reverse-map to.
 */
export function sessionFromMe(me: MeSnapshot): WorkspaceSession {
  const isAdmin = me.permissions?.includes("system.admin") || me.membership.roles.some(
    (role) => role === "admin" || role === "tenant_admin" || role.endsWith("_admin"),
  )
  return {
    userId: me.user.id,
    email: me.user.email,
    displayName: me.user.displayName,
    role: isAdmin ? "admin" : "member",
    // 成员功能 = 权限键反解 ∩ 可授予集合（billing 的键是 analytics 的子集，反解会带出
    // admin-only 功能——成员按政策不可能持有，过滤掉保持 UI 诚实）。
    functions: isAdmin
      ? allFunctionIds()
      : sanitizeGrantedFunctions(functionsForPermissions(me.permissions ?? [])),
    authMethod: "password",
    ...(me.tenant?.name ? { tenantName: me.tenant.name } : {}),
    ...(me.subscription?.planKey ? { planKey: me.subscription.planKey } : {}),
    ...(me.subscription?.planName ? { planName: me.subscription.planName } : {}),
  }
}
