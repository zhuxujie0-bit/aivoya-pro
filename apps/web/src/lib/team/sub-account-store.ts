// Client-side persistence for the sub-accounts an admin creates.
//
// This is the prototype-tier store (localStorage), matching the pattern used by
// the buyer-intelligence campaign handoffs. The durable, multi-device version
// wires createSubAccount/listSubAccounts to the `/api/v1/workspace-members`
// backend plus a `functions` column — tracked as a follow-up.

import {
  SUB_ACCOUNT_LIMIT,
  defaultSubAccountFunctions,
  isValidEmail,
  normalizeEmail,
  remainingSubAccountSlots,
  sanitizeGrantedFunctions,
  type SubAccountStatus,
  type WorkspaceFunctionId,
} from "./workspace-access"

export const SUB_ACCOUNT_STORAGE_KEY = "aivoya.team.sub-accounts.v1"

export interface TeamStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export interface SubAccount {
  id: string
  email: string
  displayName: string
  role: "member"
  status: SubAccountStatus
  functions: WorkspaceFunctionId[]
  createdAt: string
}

export type SubAccountErrorCode = "invalid_email" | "duplicate_email" | "missing_name" | "limit_reached" | "not_found"

export class SubAccountError extends Error {
  readonly code: SubAccountErrorCode

  constructor(message: string, code: SubAccountErrorCode) {
    super(message)
    this.name = "SubAccountError"
    this.code = code
  }
}

export interface CreateSubAccountInput {
  email: string
  displayName: string
  functions?: WorkspaceFunctionId[]
  createdAt?: string
  id?: string
}

function getBrowserStorage(): TeamStorage | null {
  if (typeof window === "undefined") return null
  return window.localStorage
}

function isSubAccount(value: unknown): value is SubAccount {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === "string" &&
    typeof record.email === "string" &&
    typeof record.displayName === "string" &&
    record.role === "member" &&
    (record.status === "active" || record.status === "inactive") &&
    Array.isArray(record.functions) &&
    typeof record.createdAt === "string"
  )
}

export function listSubAccounts(storage: TeamStorage | null = getBrowserStorage()): SubAccount[] {
  if (!storage) return []
  const raw = storage.getItem(SUB_ACCOUNT_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isSubAccount).map((account) => ({
      ...account,
      functions: sanitizeGrantedFunctions(account.functions),
    }))
  } catch {
    return []
  }
}

/** Count of sub-accounts that occupy a slot (active or inactive both persist). */
export function activeSubAccountCount(storage: TeamStorage | null = getBrowserStorage()): number {
  return listSubAccounts(storage).filter((account) => account.status === "active").length
}

function persist(storage: TeamStorage, accounts: SubAccount[]): void {
  storage.setItem(SUB_ACCOUNT_STORAGE_KEY, JSON.stringify(accounts))
}

/**
 * Create a sub-account. Enforces the per-admin limit against currently active
 * sub-accounts, validates the email, and rejects duplicates. Throws
 * SubAccountError on any rule violation so callers can surface a clear message.
 */
export function createSubAccount(
  input: CreateSubAccountInput,
  storage: TeamStorage | null = getBrowserStorage(),
): SubAccount {
  const email = normalizeEmail(input.email)
  const displayName = input.displayName.trim()
  if (!isValidEmail(email)) throw new SubAccountError("请输入有效邮箱地址", "invalid_email")
  if (!displayName) throw new SubAccountError("请输入成员姓名", "missing_name")

  const existing = storage ? listSubAccounts(storage) : []
  const activeCount = existing.filter((account) => account.status === "active").length
  if (remainingSubAccountSlots(activeCount) <= 0) {
    throw new SubAccountError(`每个管理员最多可创建 ${SUB_ACCOUNT_LIMIT} 个子账号`, "limit_reached")
  }
  if (existing.some((account) => account.email === email && account.status === "active")) {
    throw new SubAccountError("该邮箱已存在于团队中", "duplicate_email")
  }

  const account: SubAccount = {
    id: input.id ?? `sub-${email}`,
    email,
    displayName,
    role: "member",
    status: "active",
    functions: sanitizeGrantedFunctions(input.functions ?? defaultSubAccountFunctions()),
    createdAt: input.createdAt ?? new Date().toISOString(),
  }

  if (storage) persist(storage, [account, ...existing.filter((candidate) => candidate.id !== account.id)])
  return account
}

/** Replace the granted functions for a sub-account. */
export function updateSubAccountFunctions(
  id: string,
  functions: readonly WorkspaceFunctionId[],
  storage: TeamStorage | null = getBrowserStorage(),
): SubAccount {
  const accounts = storage ? listSubAccounts(storage) : []
  const target = accounts.find((account) => account.id === id)
  if (!target) throw new SubAccountError("未找到该子账号", "not_found")
  const updated: SubAccount = { ...target, functions: sanitizeGrantedFunctions(functions) }
  if (storage) persist(storage, accounts.map((account) => (account.id === id ? updated : account)))
  return updated
}

/** Deactivate a sub-account, freeing its slot. */
export function deactivateSubAccount(
  id: string,
  storage: TeamStorage | null = getBrowserStorage(),
): void {
  const accounts = storage ? listSubAccounts(storage) : []
  if (!accounts.some((account) => account.id === id)) {
    throw new SubAccountError("未找到该子账号", "not_found")
  }
  if (storage) {
    persist(storage, accounts.map((account) => (account.id === id ? { ...account, status: "inactive" } : account)))
  }
}

export function findActiveSubAccountByEmail(
  email: string,
  storage: TeamStorage | null = getBrowserStorage(),
): SubAccount | null {
  const normalized = normalizeEmail(email)
  return listSubAccounts(storage).find(
    (account) => account.email === normalized && account.status === "active",
  ) ?? null
}
