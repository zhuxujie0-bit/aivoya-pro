import { beforeEach, describe, expect, it } from "vitest"

import {
  MIN_PASSWORD_LENGTH,
  RegistrationError,
  findRegisteredAccount,
  hashPassword,
  isRegisteredEmail,
  listRegisteredAccounts,
  registerAccount,
  verifyCredentials,
} from "./account-registry"
import type { TeamStorage } from "./sub-account-store"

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
const valid = {
  company: "宁波精成汽车部件",
  displayName: "王珂",
  email: "Wangke@Example.com",
  password: "supersafe1",
  confirmPassword: "supersafe1",
}

beforeEach(() => {
  storage = memoryStorage()
})

describe("registerAccount", () => {
  it("registers a new company workspace with a normalized email and hashed password", () => {
    const account = registerAccount(valid, storage)
    expect(account.email).toBe("wangke@example.com")
    expect(account.company).toBe("宁波精成汽车部件")
    expect(account.passwordHash).not.toContain("supersafe1")
    expect(account.passwordHash).toBe(hashPassword("supersafe1"))
    expect(listRegisteredAccounts(storage)).toHaveLength(1)
  })

  it("requires company, name and email", () => {
    expect(() => registerAccount({ ...valid, company: "  " }, storage)).toThrow(RegistrationError)
    expect(() => registerAccount({ ...valid, displayName: "" }, storage)).toThrow(/公司名称/)
  })

  it("rejects invalid emails", () => {
    expect(() => registerAccount({ ...valid, email: "nope" }, storage)).toThrow(/有效邮箱/)
  })

  it("enforces a minimum password length", () => {
    expect(() => registerAccount({ ...valid, password: "short", confirmPassword: "short" }, storage))
      .toThrow(new RegExp(String(MIN_PASSWORD_LENGTH)))
  })

  it("rejects mismatched password confirmation", () => {
    expect(() => registerAccount({ ...valid, confirmPassword: "different1" }, storage)).toThrow(/不一致/)
  })

  it("rejects an already-registered email", () => {
    registerAccount(valid, storage)
    expect(() => registerAccount({ ...valid, displayName: "Someone Else" }, storage)).toThrow(/已注册/)
  })
})

describe("credential verification", () => {
  it("verifies the right password and rejects the wrong one", () => {
    registerAccount(valid, storage)
    expect(verifyCredentials("wangke@example.com", "supersafe1", storage)).toBe(true)
    expect(verifyCredentials("WANGKE@example.com", "supersafe1", storage)).toBe(true)
    expect(verifyCredentials("wangke@example.com", "wrongpass1", storage)).toBe(false)
    expect(verifyCredentials("stranger@example.com", "supersafe1", storage)).toBe(false)
  })

  it("reports whether an email is registered", () => {
    expect(isRegisteredEmail("wangke@example.com", storage)).toBe(false)
    registerAccount(valid, storage)
    expect(isRegisteredEmail("wangke@example.com", storage)).toBe(true)
    expect(findRegisteredAccount("wangke@example.com", storage)?.displayName).toBe("王珂")
  })
})

describe("SSR safety", () => {
  it("returns empty when storage is null and still returns a created account", () => {
    expect(listRegisteredAccounts(null)).toEqual([])
    const account = registerAccount(valid, null)
    expect(account.email).toBe("wangke@example.com")
  })
})
