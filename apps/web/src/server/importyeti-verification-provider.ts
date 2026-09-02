import type { ProviderErrorCategory } from "../lib/buyer-intelligence/contracts"
import type { CompanyRecord, LeadEvidence, SearchLeadsServerEnv, SearchSource, VerificationStatus } from "./search-leads-api"
import { VerificationProviderError } from "./everify-provider"
import type { McpFetch } from "./mcp-streamable-http-client"

export interface ImportYetiVerificationResult {
  status: VerificationStatus
  source?: SearchSource
  evidence?: LeadEvidence
  usage?: { providerId: string; operation: string; credits: number; totalCallCount: number; cachedCallCount: number; newCallCount: number; status: "completed" | "failed" | "cached"; requestId?: string; recordedAt: string; id: string }
  matchedSlug?: string
}

export interface ImportYetiVerificationInput {
  lead: { id: string; companyId: string; contactId?: string }
  company: Pick<CompanyRecord, "name" | "domain" | "website" | "importYetiSlug">
  now: string
}

export interface ImportYetiProviderOptions {
  env?: Pick<SearchLeadsServerEnv, "IMPORTYETI_API_KEY" | "IMPORTYETI_BASE_URL">
  apiKey?: string
  baseUrl?: string
  fetch?: McpFetch
}

export function createImportYetiVerificationProvider(options: ImportYetiProviderOptions) {
  const apiKey = (options.apiKey ?? options.env?.IMPORTYETI_API_KEY ?? "").trim()
  const baseUrl = (options.baseUrl ?? options.env?.IMPORTYETI_BASE_URL ?? "https://data.importyeti.com").replace(/\/+$/u, "")
  const fetcher = options.fetch ?? (typeof fetch === "function" ? fetch.bind(globalThis) : undefined)
  return {
    async verify(input: ImportYetiVerificationInput): Promise<ImportYetiVerificationResult> {
      if (!apiKey) throw new VerificationProviderError({ providerId: "importyeti", category: "missing_config", message: "ImportYeti verification provider is not configured.", retryable: false })
      if (!fetcher) throw new VerificationProviderError({ providerId: "importyeti", category: "provider_unavailable", message: "ImportYeti verification provider is unavailable.", retryable: true })
      const directSlug = clean(input.company.importYetiSlug)
      let requestId = `importyeti-verify-${hash(input.lead.id)}`
      let slug = directSlug
      if (!slug) {
        const searchUrl = new URL(`${baseUrl}/v1.0/company/search`)
        searchUrl.searchParams.set("name", input.company.name)
        searchUrl.searchParams.set("page_size", "20")
        const search = await request(searchUrl, apiKey, fetcher)
        requestId = search.requestId ?? requestId
        const candidates = extractRecords(search.payload)
        const exactMatches = candidates.filter((candidate) => exactMatch(candidate, input.company))
        if (exactMatches.length > 1) return { status: "risky", matchedSlug: undefined }
        if (exactMatches.length === 1) {
          slug = candidateSlug(exactMatches[0])
        } else {
          // ImportYeti often stores a legal/brand root ("James Avery") while the lead pool carries a
          // retail suffix ("James Avery Artisan Jewelry"). Do not accept that loose name match alone:
          // fetch only the bounded candidates and confirm identity from detail aliases/domain/title.
          const candidateDetails = await Promise.all(candidates.slice(0, 5).map(async (candidate) => {
            const candidateId = candidateSlug(candidate)
            if (!candidateId || !namesRelated(candidateName(candidate), input.company.name)) return undefined
            const result = await request(new URL(`${baseUrl}/v1.0/company/${encodeURIComponent(candidateId)}`), apiKey, fetcher)
            return detailMatchesCompany(result.payload, input.company) ? candidateId : undefined
          }))
          const confirmed = [...new Set(candidateDetails.filter((value): value is string => Boolean(value)))]
          if (confirmed.length > 1) return { status: "risky", matchedSlug: undefined }
          slug = confirmed[0]
        }
        if (!slug) return { status: "unknown" }
      }
      const detailUrl = new URL(`${baseUrl}/v1.0/company/${encodeURIComponent(slug)}`)
      const detail = await request(detailUrl, apiKey, fetcher)
      requestId = detail.requestId ?? requestId
      const facts = tradeFacts(detail.payload)
      if (!facts.positive) return { status: "unknown", matchedSlug: slug }
      const source: SearchSource = {
        id: `source-${hash(`${input.lead.id}:importyeti:${requestId}`)}`,
        providerId: "importyeti",
        operation: "reverse_evidence_verification",
        mode: "live",
        status: "completed",
        capturedAt: input.now,
        requestId,
        license: "ImportYeti trade-data response; retain evidence according to provider terms.",
      }
      const evidence: LeadEvidence = {
        id: `evidence-${hash(`${source.id}:${input.lead.id}`)}`,
        leadId: input.lead.id,
        companyId: input.lead.companyId,
        contactId: input.lead.contactId,
        providerId: "importyeti",
        sourceId: source.id,
        claim: facts.claim,
        capturedAt: input.now,
        confidence: 0.9,
        license: source.license,
      }
      return {
        status: "verified",
        source,
        evidence,
        matchedSlug: slug,
        usage: usageEntry(requestId, input.now),
      }
    },
  }
}

async function request(url: URL, apiKey: string, fetcher: McpFetch): Promise<{ payload: unknown; requestId?: string }> {
  let response: Response
  try {
    response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", IYApiKey: apiKey } })
  } catch {
    throw new VerificationProviderError({ providerId: "importyeti", category: "provider_unavailable", message: "ImportYeti verification provider is unavailable.", retryable: true })
  }
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") ?? undefined
  const text = await response.text().catch(() => "")
  let payload: unknown = {}
  try { payload = text ? JSON.parse(text) as unknown : {} } catch { payload = {} }
  if (!response.ok) {
    const category: ProviderErrorCategory = response.status === 401 ? "authentication_failed" : response.status === 403 ? "authorization_failed" : response.status === 404 ? "record_not_found" : response.status === 429 ? "rate_limited" : response.status >= 500 ? "provider_unavailable" : "unknown_provider_error"
    throw new VerificationProviderError({ providerId: "importyeti", category, message: "ImportYeti verification provider failed.", retryable: response.status === 408 || response.status === 429 || response.status >= 500, statusCode: response.status, requestId })
  }
  return { payload, requestId }
}

function candidateName(candidate: Record<string, unknown>): string {
  return first(candidate, ["title", "company_name", "consignee_name", "buyer_name", "name"])
}

function namesRelated(left: string, right: string): boolean {
  const a = normalize(left), b = normalize(right)
  if (!a || !b) return false
  const short = a.length <= b.length ? a : b
  const long = a.length <= b.length ? b : a
  // Require a meaningful full-token prefix, never arbitrary substring/fuzzy matching.
  return short.length >= 5 && (long === short || long.startsWith(`${short} `))
}

function detailMatchesCompany(payload: unknown, company: Pick<CompanyRecord, "name" | "domain" | "website">): boolean {
  const rows = extractRecords(payload)
  const detail = rows[0] ?? {}
  const detailDomain = domain(first(detail, ["website", "company_website", "domain", "company_domain"]))
  const companyDomain = domain(company.domain || company.website || "")
  if (detailDomain && companyDomain) return detailDomain === companyDomain

  const names = [
    candidateName(detail),
    ...arrayValue(detail.also_known_names).flatMap((value) => {
      if (typeof value === "string") return [value]
      if (value && typeof value === "object") return [first(value as Record<string, unknown>, ["key", "name", "title"])]
      return []
    }),
  ].filter(Boolean)
  return names.some((name) => namesRelated(name, company.name))
}

function exactMatch(candidate: Record<string, unknown>, company: Pick<CompanyRecord, "name" | "domain" | "website">): boolean {
  const candidateName = normalize(first(candidate, ["title", "company_name", "consignee_name", "buyer_name", "name"]))
  const companyName = normalize(company.name)
  const candidateDomain = domain(first(candidate, ["company_website", "website", "site", "domain", "company_domain"]))
  const companyDomain = domain(company.domain || company.website || "")
  return Boolean((companyName && candidateName === companyName) || (companyDomain && candidateDomain && companyDomain === candidateDomain))
}

function candidateSlug(candidate: Record<string, unknown>): string {
  const raw = first(candidate, ["importYetiSlug", "import_yeti_slug", "company_slug", "slug", "key", "company_key", "company_link", "company_url", "url", "link"])
  const path = raw.split(/[?#]/u)[0].replace(/\/+$/u, "")
  const match = path.match(/(?:^|\/)company\/([^/]+)$/iu)
  const slug = (match?.[1] ?? (path.includes("/") ? path.split("/").filter(Boolean).at(-1) : path) ?? "").toLowerCase()
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && /[a-z]/u.test(slug) ? slug : ""
}

function tradeFacts(payload: unknown): { positive: boolean; claim: string } {
  const records = extractRecords(payload)
  const row = records[0] ?? {}
  const data = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data as Record<string, unknown> : row
  const count = firstNumber(data, ["total_shipments", "doc_count", "shipments", "shipment_count", "totalShipments"])
  const products = first(data, ["product_description", "products"])
  if (count !== undefined && count > 0) return { positive: true, claim: `ImportYeti reports ${count} shipment${count === 1 ? "" : "s"}.` + (products ? ` Products reported: ${products}.` : "") }
  const shipmentRows = arrayValue(data.shipments)
  if (shipmentRows.length > 0) return { positive: true, claim: `ImportYeti reports ${shipmentRows.length} trade record${shipmentRows.length === 1 ? "" : "s"}.` }
  return { positive: false, claim: "" }
}

function extractRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(extractRecords)
  if (!value || typeof value !== "object") return []
  const record = value as Record<string, unknown>
  for (const key of ["results", "records", "items", "companies", "data"]) {
    if (record[key] !== undefined) {
      const nested = extractRecords(record[key])
      if (nested.length) return nested
    }
  }
  return [record]
}
function arrayValue(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
function first(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
    if (typeof value === "number" && Number.isFinite(value)) return String(value)
  }
  return ""
}
function firstNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key]
    const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}
function normalize(value: string): string { return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/gu, " ").trim() }
function domain(value: string): string { try { return new URL(/^https?:/iu.test(value) ? value : `https://${value}`).hostname.replace(/^www\./iu, "").toLowerCase() } catch { return "" } }
function clean(value: string | undefined): string { return (value ?? "").trim() }
function hash(value: string): string { let h = 2166136261; for (const char of value) { h ^= char.charCodeAt(0); h = Math.imul(h, 16777619) } return (h >>> 0).toString(36) }
function usageEntry(requestId: string, now: string) { return { id: `usage-${hash(`importyeti:${requestId}:${now}`)}`, providerId: "importyeti", operation: "reverse_evidence_verification", credits: 1, totalCallCount: 1, cachedCallCount: 0, newCallCount: 1, status: "completed" as const, requestId, recordedAt: now } }
