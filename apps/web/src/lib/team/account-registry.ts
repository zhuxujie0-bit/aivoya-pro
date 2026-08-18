// Self-serve account registry.
//
// Lets a new company sign itself up: the person who registers becomes the admin
// (owner) of a fresh workspace. Prototype-tier persistence (localStorage), the
// same tier as the rest of the current auth. The durable version registers
// through a backend with server-side password hashing — tracked as a follow-up.

import { allFunctionIds, isValidEmail, normalizeEmail } from "./workspace-access"
import type { TeamStorage } from "./sub-account-store"

export const ACCOUNT_REGISTRY_STORAGE_KEY = "aivoya.team.accounts.v1"
export const MIN_PASSWORD_LENGTH = 8

export interface RegisteredAccount {
  id: string
  company: string
  displayName: string
  email: string
  /** Prototype-only hash — see hashPassword. */
  passwordHash: string
  createdAt: string
}

export class RegistrationError extends Error {
  readonly code:
    | "missing_field"
    | "invalid_email"
    | "weak_password"
    | "password_mismatch"
    | "email_taken"
  constructor(
    message: string,
    code:
      | "missing_field"
      | "invalid_email"
      | "weak_password"
      | "password_mismatch"
      | "email_taken",
  ) {
    super(message)
    this.code = code
    this.name = "RegistrationError"
  }
}

function getBrowserStorage(): TeamStorage | null {
  if (typeof window === "undefined") return null
  return window.localStorage
}

// NOTE: this is a lightweight, NON-SECURE hash suitable only for the prototype so
// passwords are not persisted in plain text. Real auth must hash server-side with
// a salted, slow algorithm (bcrypt/argon2). Do not rely on this for security.
export function hashPassword(password: string): string {
  let hash = 2166136261
  for (let i = 0; i < password.length; i += 1) {
    hash ^= password.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `p1:${(hash >>> 0).toString(16)}`
}

function isRegisteredAccount(value: unknown): value is RegisteredAccount {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === "string" &&
    typeof record.company === "string" &&
    typeof record.displayName === "string" &&
    typeof record.email === "string" &&
    typeof record.passwordHash === "string" &&
    typeof record.createdAt === "string"
  )
}

export function listRegisteredAccounts(storage: TeamStorage | null = getBrowserStorage()): RegisteredAccount[] {
  if (!storage) return []
  const raw = storage.getItem(ACCOUNT_REGISTRY_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isRegisteredAccount) : []
  } catch {
    return []
  }
}

export function findRegisteredAccount(
  email: string,
  storage: TeamStorage | null = getBrowserStorage(),
): RegisteredAccount | null {
  const normalized = normalizeEmail(email)
  return listRegisteredAccounts(storage).find((account) => account.email === normalized) ?? null
}

export function isRegisteredEmail(email: string, storage: TeamStorage | null = getBrowserStorage()): boolean {
  return findRegisteredAccount(email, storage) !== null
}

export interface RegisterAccountInput {
  company: string
  displayName: string
  email: string
  password: string
  confirmPassword?: string
  createdAt?: string
  id?: string
}

/**
 * Register a new company workspace. The registrant becomes its admin. Validates
 * required fields, email shape, password strength and match, and rejects an
 * already-registered email. Throws RegistrationError on any rule violation.
 */
export function registerAccount(
  input: RegisterAccountInput,
  storage: TeamStorage | null = getBrowserStorage(),
): RegisteredAccount {
  const company = input.company.trim()
  const displayName = input.displayName.trim()
  const email = normalizeEmail(input.email)

  if (!company || !displayName || !email) {
    throw new RegistrationError("请填写公司名称、姓名与邮箱", "missing_field")
  }
  if (!isValidEmail(email)) {
    throw new RegistrationError("请输入有效邮箱地址", "invalid_email")
  }
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new RegistrationError(`密码至少 ${MIN_PASSWORD_LENGTH} 位`, "weak_password")
  }
  if (input.confirmPassword !== undefined && input.password !== input.confirmPassword) {
    throw new RegistrationError("两次输入的密码不一致", "password_mismatch")
  }
  const existing = storage ? listRegisteredAccounts(storage) : []
  if (existing.some((account) => account.email === email)) {
    throw new RegistrationError("该邮箱已注册，请直接登录", "email_taken")
  }

  const account: RegisteredAccount = {
    id: input.id ?? `acct-${email}`,
    company,
    displayName,
    email,
    passwordHash: hashPassword(input.password),
    createdAt: input.createdAt ?? new Date().toISOString(),
  }
  if (storage) storage.setItem(ACCOUNT_REGISTRY_STORAGE_KEY, JSON.stringify([account, ...existing]))
  return account
}

/** Verify a registered account's credentials. */
export function verifyCredentials(
  email: string,
  password: string,
  storage: TeamStorage | null = getBrowserStorage(),
): boolean {
  const account = findRegisteredAccount(email, storage)
  return account !== null && account.passwordHash === hashPassword(password)
}

/** The functions a registered admin holds (all of them). */
export function registeredAccountFunctions() {
  return allFunctionIds()
}
