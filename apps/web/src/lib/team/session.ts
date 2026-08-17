// Workspace session — who is currently signed in and what they can do.
//
// The login screen resolves the entered email into a session: the workspace
// owner (an admin holding every function) or one of the admin's sub-accounts
// (a member holding only its granted functions). The session is persisted so
// the rest of the app — notably the Team settings section — can gate admin-only
// actions such as creating sub-accounts and assigning functions.

import { CURRENT_USER } from "@/data/mock"
import {
  allFunctionIds,
  normalizeEmail,
  sanitizeGrantedFunctions,
  type WorkspaceFunctionId,
  type WorkspaceRole,
} from "./workspace-access"
import { findActiveSubAccountByEmail, type TeamStorage } from "./sub-account-store"

export const SESSION_STORAGE_KEY = "aivoya.team.session.v1"

export interface WorkspaceSession {
  userId: string
  email: string
  displayName: string
  role: WorkspaceRole
  functions: WorkspaceFunctionId[]
}

/** The primary admin account for the workspace (the demo owner). */
export const OWNER_EMAIL = normalizeEmail(CURRENT_USER.email)

export function ownerSession(): WorkspaceSession {
  return {
    userId: "owner",
    email: OWNER_EMAIL,
    displayName: CURRENT_USER.name,
    role: "admin",
    functions: allFunctionIds(),
  }
}

function getBrowserStorage(): TeamStorage | null {
  if (typeof window === "undefined") return null
  return window.localStorage
}

/**
 * Resolve a login email into a session. Returns the owner admin session for the
 * owner email, a member session for a matching active sub-account, or null when
 * the email belongs to no known account.
 */
export function resolveLogin(
  email: string,
  storage: TeamStorage | null = getBrowserStorage(),
): WorkspaceSession | null {
  const normalized = normalizeEmail(email)
  if (!normalized) return null
  if (normalized === OWNER_EMAIL) return ownerSession()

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
    return {
      userId: parsed.userId,
      email: parsed.email,
      displayName: parsed.displayName,
      role: parsed.role,
      functions:
        parsed.role === "admin"
          ? allFunctionIds()
          : sanitizeGrantedFunctions(parsed.functions as WorkspaceFunctionId[]),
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
