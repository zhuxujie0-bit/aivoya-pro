import { beforeEach, describe, expect, it } from "vitest"

import { createSubAccount, type TeamStorage } from "./sub-account-store"
import { registerAccount } from "./account-registry"
import {
  clearSession,
  getSession,
  isAdminSession,
  registeredAccountSession,
  resolveLogin,
  sessionHasFunction,
  setSession,
} from "./session"
import { allFunctionIds } from "./workspace-access"

function memoryStorage(): TeamStorage {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

let storage: TeamStorage

beforeEach(() => {
  storage = memoryStorage()
})

describe("resolveLogin", () => {
  it("resolves an active sub-account to a scoped member session", () => {
    createSubAccount({ email: "rep@example.com", displayName: "Rep", functions: ["leads", "campaigns"] }, storage)
    const session = resolveLogin("rep@example.com", storage)
    expect(session?.role).toBe("member")
    expect(session?.displayName).toBe("Rep")
    expect(session?.functions).toEqual(["leads", "campaigns"])
    expect(isAdminSession(session)).toBe(false)
  })

  it("resolves a self-registered account to its admin session", () => {
    registerAccount(
      { company: "NewCo", displayName: "New Owner", email: "owner@newco.com", password: "supersafe1" },
      storage,
    )
    const session = resolveLogin("owner@newco.com", storage)
    expect(session?.role).toBe("admin")
    expect(session?.displayName).toBe("New Owner")
    expect(session?.functions).toEqual(allFunctionIds())
  })

  it("returns null for an unknown email", () => {
    expect(resolveLogin("stranger@example.com", storage)).toBeNull()
    expect(resolveLogin("", storage)).toBeNull()
  })
})

describe("session persistence", () => {
  it("round-trips a member session and enforces admin functions on read", () => {
    createSubAccount({ email: "rep@example.com", displayName: "Rep", functions: ["inbox"] }, storage)
    const session = resolveLogin("rep@example.com", storage)!
    setSession(session, storage)
    expect(getSession(storage)?.functions).toEqual(["inbox"])

    setSession({ ...session, role: "admin", functions: [] }, storage)
    // An admin session always reads back with the full function set.
    expect(getSession(storage)?.functions).toEqual(allFunctionIds())
  })

  it("returns null for absent or malformed session data", () => {
    expect(getSession(storage)).toBeNull()
    storage.setItem("aivoya.team.session.v1", "not json")
    expect(getSession(storage)).toBeNull()
  })

  it("clears the persisted workspace session", () => {
    setSession({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Admin",
      role: "admin",
      functions: allFunctionIds(),
      tenantName: "Stored Tenant",
    }, storage)
    clearSession(storage)
    expect(getSession(storage)).toBeNull()
  })

  it("persists the tenant name supplied by the real /me session", () => {
    setSession({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Admin",
      role: "admin",
      functions: [],
      tenantName: "Stored Tenant",
    }, storage)
    expect(getSession(storage)?.tenantName).toBe("Stored Tenant")
  })
})

describe("sessionHasFunction", () => {
  it("grants everything to admins and only granted ids to members", () => {
    const admin = registeredAccountSession({
      id: "admin-1",
      company: "Stored Tenant",
      displayName: "Admin",
      email: "admin@example.com",
      passwordHash: "hash",
      createdAt: "2026-09-01T00:00:00.000Z",
    })
    expect(sessionHasFunction(admin, "billing")).toBe(true)

    createSubAccount({ email: "rep@example.com", displayName: "Rep", functions: ["leads"] }, storage)
    const member = resolveLogin("rep@example.com", storage)
    expect(sessionHasFunction(member, "leads")).toBe(true)
    expect(sessionHasFunction(member, "billing")).toBe(false)
    expect(sessionHasFunction(null, "leads")).toBe(false)
  })
})
