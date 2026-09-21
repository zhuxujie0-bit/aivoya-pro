// Workspace access policy — the rules that govern admin accounts and the
// sub-accounts they create.
//
// An admin account may create up to SUB_ACCOUNT_LIMIT sub-accounts. Each
// sub-account is granted a subset of "functions" (product modules). Some
// functions are administrative (billing, integrations, compliance, team) and
// can never be granted to a sub-account — only admins hold them.
//
// This module is pure (no storage, no React) so every rule is unit-testable.

import type { WorkspaceFunctionId } from "@aivoya/contracts"

export const SUB_ACCOUNT_LIMIT = 10

export type WorkspaceRole = "admin" | "member"
export type SubAccountStatus = "active" | "inactive"

// WorkspaceFunctionId is the single source of truth in @aivoya/contracts (auth/members),
// where each id also maps to canonical permission keys. Re-exported here so existing
// imports from "@/lib/team/workspace-access" keep working.
export type { WorkspaceFunctionId }

export interface WorkspaceFunction {
  id: WorkspaceFunctionId
  label: string
  description: string
  /** Admin-only functions can never be granted to a sub-account. */
  adminOnly: boolean
}

export const WORKSPACE_FUNCTIONS: readonly WorkspaceFunction[] = [
  { id: "leads", label: "线索池", description: "查看与编辑线索", adminOnly: false },
  { id: "discovery", label: "客户发现", description: "运行买家搜索与发现", adminOnly: false },
  { id: "campaigns", label: "触达活动", description: "创建与发送触达活动", adminOnly: false },
  { id: "inbox", label: "统一回复", description: "处理统一收件箱会话", adminOnly: false },
  { id: "products", label: "产品资料库", description: "上传产品资料并维护产品知识档案", adminOnly: false },
  { id: "content", label: "内容生成", description: "生成邮件与素材内容", adminOnly: false },
  { id: "analytics", label: "数据分析", description: "查看增长与效果分析", adminOnly: false },
  { id: "integrations", label: "集成配置", description: "管理 API 与渠道集成", adminOnly: true },
  { id: "billing", label: "账单与用量", description: "查看账单与调整套餐", adminOnly: true },
  { id: "compliance", label: "合规与安全", description: "管理合规与安全策略", adminOnly: true },
  { id: "team", label: "团队管理", description: "管理成员与权限", adminOnly: true },
]

/** Function ids that an admin is allowed to grant to a sub-account. */
export function grantableFunctionIds(): WorkspaceFunctionId[] {
  return WORKSPACE_FUNCTIONS.filter((fn) => !fn.adminOnly).map((fn) => fn.id)
}

/** Every function id (admins implicitly hold all of these). */
export function allFunctionIds(): WorkspaceFunctionId[] {
  return WORKSPACE_FUNCTIONS.map((fn) => fn.id)
}

export function isGrantableFunction(id: WorkspaceFunctionId): boolean {
  return WORKSPACE_FUNCTIONS.some((fn) => fn.id === id && !fn.adminOnly)
}

/** Sub-account slots still available for a workspace with `count` sub-accounts. */
export function remainingSubAccountSlots(count: number): number {
  return Math.max(0, SUB_ACCOUNT_LIMIT - Math.max(0, count))
}

export interface CreateSubAccountGate {
  ok: boolean
  reason?: string
}

/**
 * Whether the acting user may create another sub-account right now. Only admins
 * may create them, and only while under the per-workspace limit.
 */
export function canCreateSubAccount(input: { actorRole: WorkspaceRole; currentCount: number }): CreateSubAccountGate {
  if (input.actorRole !== "admin") {
    return { ok: false, reason: "仅管理员可创建子账号" }
  }
  if (remainingSubAccountSlots(input.currentCount) <= 0) {
    return { ok: false, reason: `每个管理员最多可创建 ${SUB_ACCOUNT_LIMIT} 个子账号` }
  }
  return { ok: true }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(normalizeEmail(value))
}

/**
 * Keep only grantable function ids, de-duplicated and in catalog order. Admin-only
 * ids are silently dropped so a sub-account can never be granted them.
 */
export function sanitizeGrantedFunctions(ids: readonly WorkspaceFunctionId[]): WorkspaceFunctionId[] {
  const requested = new Set(ids)
  return grantableFunctionIds().filter((id) => requested.has(id))
}

/** Toggle a single function on or off within a granted set (admin-only ids ignored). */
export function toggleFunction(
  granted: readonly WorkspaceFunctionId[],
  id: WorkspaceFunctionId,
  enabled: boolean,
): WorkspaceFunctionId[] {
  if (!isGrantableFunction(id)) return sanitizeGrantedFunctions(granted)
  const next = new Set(sanitizeGrantedFunctions(granted))
  if (enabled) next.add(id)
  else next.delete(id)
  return sanitizeGrantedFunctions([...next])
}

/** Default functions a freshly created sub-account receives. */
export function defaultSubAccountFunctions(): WorkspaceFunctionId[] {
  return ["leads", "inbox"]
}

export function functionLabel(id: WorkspaceFunctionId): string {
  return WORKSPACE_FUNCTIONS.find((fn) => fn.id === id)?.label ?? id
}
