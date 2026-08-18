import { beforeEach, describe, expect, it } from "vitest"

import {
  activeSubAccountCount,
  createSubAccount,
  deactivateSubAccount,
  findActiveSubAccountByEmail,
  listSubAccounts,
  SubAccountError,
  updateSubAccountFunctions,
  type TeamStorage,
} from "./sub-account-store"
import { SUB_ACCOUNT_LIMIT } from "./workspace-access"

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

describe("createSubAccount", () => {
  it("creates and persists an active sub-account with sanitized functions", () => {
    const account = createSubAccount(
      { email: "Sales@Example.com", displayName: "Sales One", functions: ["leads", "billing", "campaigns"] },
      storage,
    )
    expect(account.email).toBe("sales@example.com")
    expect(account.role).toBe("member")
    expect(account.status).toBe("active")
    // admin-only "billing" dropped; result stays in catalog order
    expect(account.functions).toEqual(["leads", "campaigns"])
    expect(listSubAccounts(storage)).toHaveLength(1)
  })

  it("rejects invalid emails and missing names", () => {
    expect(() => createSubAccount({ email: "nope", displayName: "X" }, storage)).toThrow(SubAccountError)
    expect(() => createSubAccount({ email: "ok@example.com", displayName: "  " }, storage)).toThrow(/姓名/)
  })

  it("rejects duplicate active emails", () => {
    createSubAccount({ email: "dup@example.com", displayName: "First" }, storage)
    expect(() => createSubAccount({ email: "dup@example.com", displayName: "Second" }, storage)).toThrow(/已存在/)
  })

  it("enforces the 10 sub-account limit", () => {
    for (let i = 0; i < SUB_ACCOUNT_LIMIT; i += 1) {
      createSubAccount({ email: `member-${i}@example.com`, displayName: `Member ${i}` }, storage)
    }
    expect(activeSubAccountCount(storage)).toBe(SUB_ACCOUNT_LIMIT)
    expect(() => createSubAccount({ email: "overflow@example.com", displayName: "Overflow" }, storage))
      .toThrow(new RegExp(String(SUB_ACCOUNT_LIMIT)))
  })

  it("frees a slot when a sub-account is deactivated", () => {
    for (let i = 0; i < SUB_ACCOUNT_LIMIT; i += 1) {
      createSubAccount({ email: `member-${i}@example.com`, displayName: `Member ${i}` }, storage)
    }
    deactivateSubAccount("sub-member-0@example.com", storage)
    expect(activeSubAccountCount(storage)).toBe(SUB_ACCOUNT_LIMIT - 1)
    // A new one now fits.
    expect(() => createSubAccount({ email: "fresh@example.com", displayName: "Fresh" }, storage)).not.toThrow()
  })
})

describe("updateSubAccountFunctions", () => {
  it("replaces grants and drops admin-only ids", () => {
    createSubAccount({ email: "m@example.com", displayName: "M", functions: ["leads"] }, storage)
    const updated = updateSubAccountFunctions("sub-m@example.com", ["campaigns", "team", "discovery"], storage)
    expect(updated.functions).toEqual(["discovery", "campaigns"])
  })

  it("throws for an unknown sub-account", () => {
    expect(() => updateSubAccountFunctions("sub-missing", ["leads"], storage)).toThrow(/未找到/)
  })
})

describe("findActiveSubAccountByEmail", () => {
  it("finds active accounts case-insensitively and ignores inactive ones", () => {
    createSubAccount({ email: "look@example.com", displayName: "Look" }, storage)
    expect(findActiveSubAccountByEmail("LOOK@example.com", storage)?.displayName).toBe("Look")
    deactivateSubAccount("sub-look@example.com", storage)
    expect(findActiveSubAccountByEmail("look@example.com", storage)).toBeNull()
  })
})

describe("SSR safety", () => {
  it("returns empty and no-ops when storage is null", () => {
    expect(listSubAccounts(null)).toEqual([])
    expect(activeSubAccountCount(null)).toBe(0)
    // create still returns an object without throwing on null storage
    const account = createSubAccount({ email: "x@example.com", displayName: "X" }, null)
    expect(account.email).toBe("x@example.com")
  })
})
