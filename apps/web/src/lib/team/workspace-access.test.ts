import { describe, expect, it } from "vitest"

import {
  SUB_ACCOUNT_LIMIT,
  allFunctionIds,
  canCreateSubAccount,
  defaultSubAccountFunctions,
  functionLabel,
  grantableFunctionIds,
  isGrantableFunction,
  isValidEmail,
  normalizeEmail,
  remainingSubAccountSlots,
  sanitizeGrantedFunctions,
  toggleFunction,
} from "./workspace-access"

describe("function catalog", () => {
  it("marks the four administrative functions as admin-only", () => {
    const adminOnly = allFunctionIds().filter((id) => !isGrantableFunction(id))
    expect(adminOnly.sort()).toEqual(["billing", "compliance", "integrations", "team"])
  })

  it("never lists an admin-only function as grantable", () => {
    for (const id of grantableFunctionIds()) {
      expect(isGrantableFunction(id)).toBe(true)
    }
    expect(grantableFunctionIds()).not.toContain("billing")
  })

  it("resolves human labels for function ids", () => {
    expect(functionLabel("leads")).toBe("线索池")
    expect(functionLabel("campaigns")).toBe("触达活动")
  })
})

describe("remainingSubAccountSlots", () => {
  it("starts at the limit and decreases", () => {
    expect(remainingSubAccountSlots(0)).toBe(SUB_ACCOUNT_LIMIT)
    expect(remainingSubAccountSlots(3)).toBe(SUB_ACCOUNT_LIMIT - 3)
  })

  it("never goes negative even past the limit", () => {
    expect(remainingSubAccountSlots(SUB_ACCOUNT_LIMIT + 5)).toBe(0)
    expect(remainingSubAccountSlots(-2)).toBe(SUB_ACCOUNT_LIMIT)
  })
})

describe("canCreateSubAccount", () => {
  it("allows an admin under the limit", () => {
    expect(canCreateSubAccount({ actorRole: "admin", currentCount: 4 })).toEqual({ ok: true })
  })

  it("blocks a non-admin regardless of count", () => {
    const gate = canCreateSubAccount({ actorRole: "member", currentCount: 0 })
    expect(gate.ok).toBe(false)
    expect(gate.reason).toContain("管理员")
  })

  it("blocks an admin who reached the limit", () => {
    const gate = canCreateSubAccount({ actorRole: "admin", currentCount: SUB_ACCOUNT_LIMIT })
    expect(gate.ok).toBe(false)
    expect(gate.reason).toContain(String(SUB_ACCOUNT_LIMIT))
  })
})

describe("email helpers", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeEmail("  New@Example.COM ")).toBe("new@example.com")
  })

  it("validates structure", () => {
    expect(isValidEmail("sales@jingcheng-auto.com")).toBe(true)
    expect(isValidEmail("not-an-email")).toBe(false)
    expect(isValidEmail("missing@domain")).toBe(false)
  })
})

describe("function grants", () => {
  it("drops admin-only ids when sanitizing", () => {
    expect(sanitizeGrantedFunctions(["leads", "billing", "inbox", "team"])).toEqual(["leads", "inbox"])
  })

  it("de-duplicates and returns catalog order", () => {
    expect(sanitizeGrantedFunctions(["inbox", "leads", "inbox"])).toEqual(["leads", "inbox"])
  })

  it("enables and disables a grantable function", () => {
    const withCampaigns = toggleFunction(["leads"], "campaigns", true)
    expect(withCampaigns).toContain("campaigns")
    const removed = toggleFunction(withCampaigns, "campaigns", false)
    expect(removed).not.toContain("campaigns")
  })

  it("refuses to enable an admin-only function", () => {
    expect(toggleFunction(["leads"], "billing", true)).toEqual(["leads"])
  })

  it("gives new sub-accounts a safe default grant", () => {
    const defaults = defaultSubAccountFunctions()
    expect(defaults).toEqual(["leads", "inbox"])
    expect(defaults.every(isGrantableFunction)).toBe(true)
  })
})
