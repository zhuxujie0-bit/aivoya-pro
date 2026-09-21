// @vitest-environment node

import { describe, expect, it } from "vitest"

import {
  canAccessPath,
  requiredFunctionForPath,
  sessionFromMe,
} from "./function-access"
import type { WorkspaceSession } from "./session"

function memberSession(functions: WorkspaceSession["functions"]): WorkspaceSession {
  return {
    userId: "u1",
    email: "member@aivoya.test",
    displayName: "成员",
    role: "member",
    functions,
    authMethod: "password",
  }
}

describe("function access policy", () => {
  it("maps each gated path prefix to its function and leaves shared pages open", () => {
    expect(requiredFunctionForPath("/content")).toBe("content")
    expect(requiredFunctionForPath("/products")).toBe("products")
    expect(requiredFunctionForPath("/products/p-1")).toBe("products")
    expect(requiredFunctionForPath("/search")).toBe("discovery")
    expect(requiredFunctionForPath("/leads")).toBe("leads")
    expect(requiredFunctionForPath("/campaigns/c-1")).toBe("campaigns")
    expect(requiredFunctionForPath("/inbox")).toBe("inbox")
    expect(requiredFunctionForPath("/analytics")).toBe("analytics")
    expect(requiredFunctionForPath("/agents")).toBe("campaigns")
    expect(requiredFunctionForPath("/")).toBeNull()
    expect(requiredFunctionForPath("/settings")).toBeNull()
    // Prefix matching must not swallow unrelated segments.
    expect(requiredFunctionForPath("/leadership")).toBeNull()
  })

  it("lets admins and session-less callers through everywhere", () => {
    const admin: WorkspaceSession = { ...memberSession([]), role: "admin" }
    for (const path of ["/content", "/leads", "/campaigns", "/analytics"]) {
      expect(canAccessPath(admin, path)).toBe(true)
      expect(canAccessPath(null, path)).toBe(true)
    }
  })

  it("restricts members to granted functions while keeping shared pages open", () => {
    const session = memberSession(["leads", "discovery", "campaigns", "inbox"])
    expect(canAccessPath(session, "/leads")).toBe(true)
    expect(canAccessPath(session, "/search")).toBe(true)
    expect(canAccessPath(session, "/campaigns")).toBe(true)
    expect(canAccessPath(session, "/agents")).toBe(true)
    expect(canAccessPath(session, "/inbox")).toBe(true)
    expect(canAccessPath(session, "/content")).toBe(false)
    expect(canAccessPath(session, "/products")).toBe(false)
    expect(canAccessPath(session, "/analytics")).toBe(false)
    expect(canAccessPath(session, "/")).toBe(true)
    expect(canAccessPath(session, "/settings")).toBe(true)
  })

  it("derives member functions from real /me permission keys", () => {
    const session = sessionFromMe({
      user: { id: "u1", email: "sales@aivoya.test", displayName: "销售" },
      membership: { roles: ["member:u1"] },
      permissions: ["tenant.read", "lead.read", "lead.manage", "inbox.read", "inbox.manage"],
    })
    expect(session.role).toBe("member")
    expect(session.functions).toEqual(["leads", "inbox"])
  })

  it("grants admins the full function set regardless of listed permissions", () => {
    const session = sessionFromMe({
      user: { id: "a1", email: "admin@aivoya.test", displayName: "管理员" },
      membership: { roles: ["tenant_admin"] },
      permissions: [],
    })
    expect(session.role).toBe("admin")
    expect(session.functions).toContain("content")
    expect(session.functions).toContain("team")
  })

  it("preserves pricing access for a verified internal operator", () => {
    const session = sessionFromMe({
      user: { id: "o1", email: "operator@aivoya.test", displayName: "Internal operator" },
      membership: { roles: ["operator"] },
      permissions: ["system.admin"],
    })
    expect(session.role).toBe("admin")
    expect(session.functions).toContain("billing")
    expect(canAccessPath(session, "/pricing")).toBe(true)
  })

  it("does not infer internal admin access from an operator role name or admin email", () => {
    const session = sessionFromMe({
      user: { id: "o2", email: "admin@aivoya.test", displayName: "Administrator" },
      membership: { roles: ["operator"] },
      permissions: ["tenant.read", "analytics.read"],
    })
    expect(session.role).toBe("member")
    expect(session.functions).not.toContain("billing")
    expect(canAccessPath(session, "/pricing")).toBe(false)
  })

  it("treats a member with no permissions as having no gated access", () => {
    const session = sessionFromMe({
      user: { id: "u2", email: "empty@aivoya.test", displayName: "空" },
      membership: { roles: ["member:u2"] },
    })
    expect(session.functions).toEqual([])
    expect(canAccessPath(session, "/leads")).toBe(false)
    expect(canAccessPath(session, "/")).toBe(true)
  })
})
