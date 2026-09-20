import { normalizeWebsiteUrl } from "../../lib/url/normalize-website-url"
import type {
  ProviderErrorCategory,
} from "../../lib/buyer-intelligence/contracts"
import type {
  CompanyRecord,
  ContactRecord,
  LeadEvidence,
  LeadRecord,
  LeadStage,
  ManualCustomerInput,
  ProviderErrorBody,
  ProviderUsageEntry,
  SearchLeadsFetch,
  SearchLeadsServerContext,
  SearchSource,
  VerificationStatus,
} from "./contracts"
import { ManualCustomerIdentityAmbiguityError } from "./contracts"

export function providerError(
  providerId: string,
  category: ProviderErrorCategory,
  message: string,
  retryable: boolean,
  statusCode?: number,
  requestId?: string,
): ProviderErrorBody {
  return {
    providerId,
    category,
    message: redact(message),
    retryable,
    ...(statusCode === undefined ? {} : { statusCode }),
    ...(requestId ? { requestId } : {}),
  }
}

export function failedSource(
  providerId: string,
  operation: string,
  category: ProviderErrorCategory,
  jobId: string,
  context: SearchLeadsServerContext,
): SearchSource {
  return {
    id: `source-${stableHash(`${jobId}:${providerId}:${operation}:${category}`)}`,
    providerId,
    operation,
    mode: "manual",
    status: "failed",
    capturedAt: context.now(),
    license: "Provider was not configured; no external call was made.",
    error: providerError(providerId, category, `${providerId} is not configured.`, false),
  }
}

export function usageEntry(input: {
  providerId: string
  operation: string
  status: "completed" | "failed" | "cached"
  now: string
  totalCallCount?: number
  cachedCallCount?: number
  newCallCount?: number
  credits?: number
  requestId?: string
  searchJobId?: string
}): ProviderUsageEntry {
  return {
    id: `usage-${stableHash(`${input.providerId}:${input.operation}:${input.requestId ?? ""}:${input.now}`)}`,
    providerId: input.providerId,
    operation: input.operation,
    credits: input.credits ?? 0,
    totalCallCount: input.totalCallCount ?? ((input.cachedCallCount ?? 0) + (input.newCallCount ?? 0)),
    cachedCallCount: input.cachedCallCount ?? 0,
    newCallCount: input.newCallCount ?? 0,
    status: input.status,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.searchJobId ? { searchJobId: input.searchJobId } : {}),
    recordedAt: input.now,
  }
}

export function summarizeUsage(records: ProviderUsageEntry[]) {
  return records.reduce((total, entry) => ({
    credits: total.credits + entry.credits,
    totalCallCount: total.totalCallCount + entry.totalCallCount,
    cachedCallCount: total.cachedCallCount + entry.cachedCallCount,
    newCallCount: total.newCallCount + entry.newCallCount,
  }), {
    credits: 0,
    totalCallCount: 0,
    cachedCallCount: 0,
    newCallCount: 0,
  })
}


export function expandLead(
  lead: LeadRecord,
  companies: Map<string, CompanyRecord>,
  contacts: Map<string, ContactRecord>,
  evidence: Map<string, LeadEvidence>,
): LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] } {
  const company = companies.get(lead.companyId)
  const contact = lead.contactId ? contacts.get(lead.contactId) : undefined
  return {
    ...lead,
    company: company ?? emptyCompany(lead.companyId),
    ...(contact ? { contact } : {}),
    evidence: lead.evidenceIds.map((id) => evidence.get(id)).filter((item): item is LeadEvidence => Boolean(item)),
  }
}

function emptyCompany(id: string): CompanyRecord {
  return {
    id,
    name: "Unknown company",
    normalizedName: "unknown company",
    sourceIds: [],
    createdAt: isoNow(),
    updatedAt: isoNow(),
  }
}

export function normalizeManualCompany(
  input: ManualCustomerInput["company"],
  sourceId: string,
): Omit<CompanyRecord, "id" | "createdAt" | "updatedAt"> {
  const name = cleanString(input.name)
  const website = cleanString(input.website) || undefined
  return {
    name,
    normalizedName: normalizeName(name),
    domain: normalizeDomain(website),
    website,
    category: cleanString(input.category) || undefined,
    country: cleanString(input.country) || undefined,
    state: cleanString(input.state) || undefined,
    city: cleanString(input.city) || undefined,
    address: cleanString(input.address) || undefined,
    phone: cleanString(input.phone) || undefined,
    sourceIds: [sourceId],
  }
}

export function normalizeManualContact(
  input: ManualCustomerInput["contact"],
  companyId: string,
  sourceId: string,
): Omit<ContactRecord, "id" | "createdAt" | "updatedAt"> {
  return {
    companyId,
    fullName: cleanString(input.fullName),
    title: cleanString(input.title) || undefined,
    email: cleanString(input.email).toLowerCase() || undefined,
    phone: cleanString(input.phone) || undefined,
    linkedinUrl: cleanString(input.linkedinUrl) || undefined,
    verificationStatus: "unknown",
    sourceIds: [sourceId],
  }
}

export function manualContactUpdateFields(
  input: Omit<ContactRecord, "id" | "createdAt" | "updatedAt">,
): Partial<Pick<ContactRecord, "fullName" | "title" | "email" | "phone" | "linkedinUrl">> {
  return nonEmptyManualFields({
    fullName: input.fullName,
    title: input.title,
    email: input.email,
    phone: input.phone,
    linkedinUrl: input.linkedinUrl,
  })
}

export function manualCompanyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "country">): string {
  return input.domain
    ? `domain:${input.domain}`
    : `name-country:${normalizeName(input.name)}:${normalizeName(input.country ?? "")}`
}

export function manualContactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">): string {
  return input.email
    ? `email:${input.email.toLowerCase()}`
    : `company-name-phone:${input.companyId}:${normalizeName(input.fullName)}:${normalizePhone(input.phone ?? "")}`
}

export function manualLeadDedupKey(companyId: string, contactId: string): string {
  return `company-contact:${companyId}:${contactId}`
}

export function manualCompanyIdentityMatches(
  candidate: Pick<CompanyRecord, "domain" | "name" | "country">,
  input: Pick<CompanyRecord, "domain" | "name" | "country">,
): boolean {
  const domainMatches = Boolean(input.domain && candidate.domain?.toLowerCase() === input.domain.toLowerCase())
  const candidateCountry = normalizeName(candidate.country ?? "")
  const inputCountry = normalizeName(input.country ?? "")
  const fallbackMatches = normalizeName(candidate.name) === normalizeName(input.name)
    && (!candidateCountry || !inputCountry || candidateCountry === inputCountry)
  return domainMatches || fallbackMatches
}

export function manualContactIdentityMatches(
  candidate: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">,
  input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">,
): boolean {
  const emailMatches = Boolean(input.email && candidate.email?.toLowerCase() === input.email.toLowerCase())
  const candidatePhone = normalizePhone(candidate.phone ?? "")
  const inputPhone = normalizePhone(input.phone ?? "")
  const fallbackMatches = candidate.companyId === input.companyId
    && normalizeName(candidate.fullName) === normalizeName(input.fullName)
    && (!candidatePhone || !inputPhone || candidatePhone === inputPhone)
  return emailMatches || fallbackMatches
}

export function oneManualIdentityCandidate<T>(candidates: T[]): T | undefined {
  if (candidates.length > 1) throw new ManualCustomerIdentityAmbiguityError()
  return candidates[0]
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "")
}

export function nonEmptyManualFields<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.length > 0
    if (Array.isArray(value)) return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

export function companyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "address" | "phone">): string {
  if (input.domain) return `domain:${normalizeDomain(input.domain)}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `name-address:${normalizeName(input.name)}:${normalizeName(input.address ?? "")}`
}

export function contactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "linkedinUrl" | "phone">): string {
  if (input.email) return `email:${input.email.toLowerCase()}`
  if (input.linkedinUrl) return `linkedin:${input.linkedinUrl.toLowerCase()}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `company-name:${input.companyId}:${normalizeName(input.fullName)}`
}

export function leadDedupKey(input: Pick<LeadRecord, "companyId" | "contactId">): string {
  return `${input.companyId}:${input.contactId ?? "company"}`
}


export function statusCodeForCategory(category: ProviderErrorCategory, statusCode?: number): number {
  if (statusCode) return statusCode
  if (category === "missing_config") return 409
  if (category === "authentication_failed") return 401
  if (category === "authorization_failed") return 403
  if (category === "validation_failed") return 400
  if (category === "record_not_found") return 404
  if (category === "credit_exhausted") return 402
  if (category === "rate_limited") return 429
  return 502
}

export function categoryForStatus(status: number): ProviderErrorCategory {
  if (status === 400 || status === 422) return "validation_failed"
  if (status === 401) return "authentication_failed"
  if (status === 403) return "authorization_failed"
  if (status === 404) return "record_not_found"
  if (status === 409) return "duplicate_request"
  if (status === 402) return "credit_exhausted"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "provider_unavailable"
  return "unknown_provider_error"
}

export function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

export function zeroBounceStatus(status: string): VerificationStatus {
  const normalized = status.toLowerCase()
  if (["valid"].includes(normalized)) return "verified"
  if (["catch-all", "unknown"].includes(normalized)) return "risky"
  if (["invalid", "do_not_mail", "spamtrap", "abuse"].includes(normalized)) return "undeliverable"
  return "unknown"
}

export function zeroBounceErrorCategory(message: string): ProviderErrorCategory {
  return /api\s*key|invalid\s*key|disabled|account/i.test(message)
    ? "authentication_failed"
    : "validation_failed"
}

export function apolloVerificationStatus(status: string, email: string): VerificationStatus {
  if (!email) return "unknown"
  const normalized = status.toLowerCase()
  if (normalized === "verified") return "verified"
  if (normalized === "likely to engage" || normalized === "likely_to_engage") return "risky"
  return "unknown"
}

export function parseLeadStage(value: unknown): LeadStage | undefined {
  const stage = cleanString(value)
  return ["new", "verified", "qualified", "in_campaign", "disqualified"].includes(stage)
    ? stage as LeadStage
    : undefined
}

export function normalizeProviderName(value: string | undefined, fallback: string): string {
  return value?.trim().toLowerCase() || fallback
}

export function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim()
}


export class ManualCustomerValidationError extends Error {
  readonly field: string

  constructor(field: string, message: string) {
    super(message)
    this.name = "ManualCustomerValidationError"
    this.field = field
  }
}

export function parseManualCustomerBody(value: unknown): ManualCustomerInput {
  const body = recordValue(value)
  const company = recordValue(body.company)
  const contact = recordValue(body.contact)
  return {
    company: withoutUndefined({
      name: boundedString(company.name, "company.name", 160, true)!,
      website: normalizeOptionalUrl(company.website, "company.website"),
      category: boundedString(company.category, "company.category", 120),
      country: boundedString(company.country, "company.country", 120),
      state: boundedString(company.state, "company.state", 120),
      city: boundedString(company.city, "company.city", 120),
      address: boundedString(company.address, "company.address", 500),
      phone: boundedString(company.phone, "company.phone", 120),
    }),
    contact: withoutUndefined({
      fullName: boundedString(contact.fullName, "contact.fullName", 160, true)!,
      title: boundedString(contact.title, "contact.title", 120),
      email: normalizeBusinessEmail(contact.email),
      phone: boundedString(contact.phone, "contact.phone", 120),
      linkedinUrl: normalizeOptionalUrl(contact.linkedinUrl, "contact.linkedinUrl"),
    }),
  }
}

export function parseLegacyManualCustomerBody(body: Record<string, unknown>): ManualCustomerInput {
  return parseManualCustomerBody({
    company: {
      name: body.company,
      website: normalizeLegacyWebsite(body.website),
      country: body.country,
      state: body.state,
      city: body.city,
      phone: body.phone,
    },
    contact: {
      fullName: cleanString(body.contact) || "联系人待确认",
      title: body.title,
      email: body.email,
      phone: body.phone,
    },
  })
}

function normalizeLegacyWebsite(value: unknown): string | undefined {
  const normalized = boundedString(value, "company.website", 2_048)
  if (!normalized) return undefined
  if (/^https?:\/\//i.test(normalized)) {
    return normalizeOptionalUrl(normalized, "company.website")
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(normalized)) {
    throw new ManualCustomerValidationError("company.website", "must use http or https.")
  }
  return normalizeOptionalUrl(`https://${normalized}`, "company.website")
}

function normalizeOptionalUrl(value: unknown, field: string): string | undefined {
  const normalized = boundedString(value, field, 2_048)
  if (!normalized) return undefined
  const url = normalizeWebsiteUrl(normalized)
  if (!url) throw new ManualCustomerValidationError(field, "must be a valid http or https URL.")
  return url
}

function normalizeBusinessEmail(value: unknown): string | undefined {
  const normalized = boundedString(value, "contact.email", 254)?.toLowerCase()
  if (!normalized) return undefined
  const separator = normalized.lastIndexOf("@")
  const local = normalized.slice(0, separator)
  const domain = normalized.slice(separator + 1)
  const localIsPlausible = /^[^\s@.]+(?:\.[^\s@.]+)*$/u.test(local)
  const labels = domain.split(".")
  const domainIsPlausible = domain.length <= 253 &&
    labels.length >= 2 &&
    labels.every((label) => label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z\d-]+$/.test(label) &&
      !label.startsWith("-") &&
      !label.endsWith("-")) &&
    /[a-z]/.test(labels.at(-1) ?? "")
  if (separator <= 0 || !localIsPlausible || !domainIsPlausible) {
    throw new ManualCustomerValidationError("contact.email", "must be a valid business email address.")
  }
  return normalized
}

function boundedString(
  value: unknown,
  field: string,
  max: number,
  required = false,
): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ManualCustomerValidationError(field, "is required.")
    return undefined
  }
  if (typeof value !== "string") {
    throw new ManualCustomerValidationError(field, "must be a string.")
  }
  const normalized = value.trim().replace(/\s+/g, " ")
  if (!normalized) {
    if (required) throw new ManualCustomerValidationError(field, "is required.")
    return undefined
  }
  if (normalized.length > max) {
    throw new ManualCustomerValidationError(field, `must be ${max} characters or fewer.`)
  }
  return normalized
}

function withoutUndefined<T extends Record<string, unknown>>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as T
}


export function normalizeUrl(value: string | undefined): string | undefined {
  const clean = cleanString(value)
  if (!clean) return undefined
  return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
}

export function normalizeDomain(value: string | undefined): string | undefined {
  const url = normalizeUrl(value)
  if (!url) return undefined
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase()
  } catch {
    return cleanString(value).replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0]?.toLowerCase()
  }
}


export function unwrapRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload.flatMap((item) => Array.isArray(item) ? item : [item])
  if (!payload || typeof payload !== "object") return []
  const row = recordValue(payload)
  for (const key of ["data", "results", "items", "businesses", "records", "rows"]) {
    const values = unwrapRows(row[key])
    if (values.length) return values
  }
  return []
}


export function rankContacts(contacts: readonly ContactRecord[]): ContactRecord[] {
  const roleScore = (contact: ContactRecord): number => {
    const value = `${contact.title ?? ""} ${contact.fullName}`
    if (/procurement|purchas|sourcing|采购|采买/i.test(value)) return 3
    if (/owner|founder|president|director|manager|head|负责人|总监|经理|创始人/i.test(value)) return 2
    return 1
  }
  return [...contacts].sort((left, right) =>
    roleScore(right) - roleScore(left)
    || Number(Boolean(right.email)) - Number(Boolean(left.email))
    || right.updatedAt.localeCompare(left.updatedAt),
  )
}


export function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(cleanString).filter(Boolean) : []
}

export function firstString(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key]
    if (Array.isArray(value)) {
      const first = value.map(cleanString).find(Boolean)
      if (first) return first
    }
    const clean = cleanString(value)
    if (clean) return clean
  }
  return ""
}

export function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""
}

export function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

export function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map(cleanString).filter(Boolean)))
}

export function withoutEmpty<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.trim().length > 0
    if (Array.isArray(value)) return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

function digits(value: string): string {
  return value.replace(/\D/g, "")
}

export function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function clampInt(value: number | undefined, min: number, max: number): number {
  const parsed = Number.isFinite(value) ? Math.round(value ?? min) : min
  return Math.min(max, Math.max(min, parsed))
}

export function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

export function currentIsoFallback(value: string): string {
  return value || isoNow()
}

export function isoNow(): string {
  return new Date().toISOString()
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

export async function safeJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "")
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

export function readRequestId(response: Response): string | undefined {
  return response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") ?? undefined
}

export function requestIdFromPayload(payload: unknown): string | undefined {
  return firstString(recordValue(payload), ["id", "request_id", "requestId"])
}

export function providerPayloadStatus(payload: unknown): string {
  return cleanString(recordValue(payload).status).toLowerCase()
}

export function redact(message: string): string {
  return message
    .replace(/(api[_-]?key=)[^&\s]+/gi, "$1[redacted]")
    .replace(/(x-api-key[=:]\s*)[^\s,;]+/gi, "$1[redacted]")
    .replace(/(x-api-key"\s*:\s*")[^"]+/gi, "$1[redacted]")
    .replace(/(bearer\s+)[^\s,;]+/gi, "$1[redacted]")
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Idempotency-Key",
    },
  })
}

export function requireMethod(request: Request, method: string): Response | undefined {
  if (request.method === method) return undefined
  return methodNotAllowed([method])
}

export function methodNotAllowed(methods: string[]): Response {
  return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", `Method not allowed. Use ${methods.join(", ")}.`, false) }, 405)
}

export function defaultFetch(): SearchLeadsFetch | undefined {
  return typeof fetch === "function" ? fetch.bind(globalThis) : undefined
}

