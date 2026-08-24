import { beforeEach, describe, expect, it } from "vitest"

import { createSubAccount, type TeamStorage } from "./sub-account-store"
import { registerAccount } from "./account-registry"
import {
  OWNER_EMAIL,
  clearSession,
  enterpriseSession,
  getSession,
  isAdminSession,
  ownerSession,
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
  it("resolves the owner email to a full admin session", () => {
    const session = resolveLogin(OWNER_EMAIL.toUpperCase(), storage)
    expect(session).not.toBeNull()
    expect(session?.role).toBe("admin")
    expect(session?.functions).toEqual(allFunctionIds())
    expect(isAdminSession(session)).toBe(true)
  })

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
    setSession(ownerSession(), storage)
    clearSession(storage)
    expect(getSession(storage)).toBeNull()
  })
})

describe("enterpriseSession", () => {
  it("signs in as the owner admin tagged with the SSO provider", () => {
    const wecom = enterpriseSession("wecom")
    expect(wecom.role).toBe("admin")
    expect(wecom.authMethod).toBe("wecom")
    expect(wecom.functions).toEqual(allFunctionIds())
    expect(enterpriseSession("dingtalk").authMethod).toBe("dingtalk")
  })

  it("persists and reads back the auth method", () => {
    setSession(enterpriseSession("dingtalk"), storage)
    const restored = getSession(storage)
    expect(restored?.authMethod).toBe("dingtalk")
    expect(isAdminSession(restored)).toBe(true)
  })
})

describe("sessionHasFunction", () => {
  it("grants everything to admins and only granted ids to members", () => {
    const admin = resolveLogin(OWNER_EMAIL, storage)
    expect(sessionHasFunction(admin, "billing")).toBe(true)

    createSubAccount({ email: "rep@example.com", displayName: "Rep", functions: ["leads"] }, storage)
    const member = resolveLogin("rep@example.com", storage)
    expect(sessionHasFunction(member, "leads")).toBe(true)
    expect(sessionHasFunction(member, "billing")).toBe(false)
    expect(sessionHasFunction(null, "leads")).toBe(false)
  })
})
