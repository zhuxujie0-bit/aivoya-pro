import { normalizeCompleteImportYetiProfile, sanitizeImportYetiProfileData } from "../importyeti-company-profile"
import type {
  ImportYetiCompanyProfileSnapshot,
  SafeProviderValue,
} from "../importyeti-company-profile-repository"
import { generateImportYetiSalesBrief } from "../importyeti-sales-brief"
import type {
  CompanyTradeDetail,
  CompanyTradeDetailResponse,
  ProviderErrorBody,
  SearchLeadsServerContext,
  TradeDetailCacheState,
} from "./contracts"
import { normalizeImportYetiSlug } from "./providers-discovery"
import {
  arrayValue,
  categoryForStatus,
  cleanString,
  firstString,
  normalizeDomain,
  normalizeName,
  numberValue,
  providerError,
  readRequestId,
  recordValue,
  requestIdFromPayload,
  retryableStatus,
  safeJson,
  stableHash,
  usageEntry,
} from "./shared"

const IMPORTYETI_COMPANY_PROFILE_SCHEMA_VERSION = "importyeti-company-profile-v1"

type StoredTradeDetailResult = {
  snapshot?: ImportYetiCompanyProfileSnapshot
  legacyDetail?: CompanyTradeDetail
  cacheState: TradeDetailCacheState
}

type TradeDetailLoadResult = StoredTradeDetailResult | { error: ProviderErrorBody }

// Coalesce only concurrent cache misses. Durable snapshots remain the source of
// truth across runtime restarts and are always checked again within the flight.
const detailFlights = new Map<string, Promise<TradeDetailLoadResult>>()

export function latestTimestamp(values: readonly (string | undefined)[]): string | undefined {
  return values
    .filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0]
}

export function isFreshTimestamp(value: string | undefined, now: string, maxAgeMs: number): boolean {
  if (!value) return false
  const valueMs = Date.parse(value)
  const nowMs = Date.parse(now)
  return Number.isFinite(valueMs) && Number.isFinite(nowMs) && valueMs <= nowMs && nowMs - valueMs <= maxAgeMs
}

export function cloneCompanyTradeDetail(detail: CompanyTradeDetail): CompanyTradeDetail {
  return {
    ...detail,
    ...(detail.suppliers ? { suppliers: detail.suppliers.map((supplier) => ({ ...supplier })) } : {}),
  }
}

/** Adapt the retained legacy snapshot into the new profile-shaped read model without writing it back. */
export function legacyTradeDetailSnapshot(detail: CompanyTradeDetail, tenantId: string): ImportYetiCompanyProfileSnapshot {
  const profileData: Record<string, SafeProviderValue> = {
    date_range: {
      ...(detail.firstShipmentDate ? { start_date: detail.firstShipmentDate } : {}),
      ...(detail.lastShipmentDate ? { end_date: detail.lastShipmentDate } : {}),
    },
    ...(detail.totalShipments !== undefined ? { total_shipments: detail.totalShipments } : {}),
    ...(detail.monthlyTeuRecent !== undefined || detail.monthlyTeuPrior !== undefined ? {
      avg_teu_per_month: {
        ...(detail.monthlyTeuRecent !== undefined ? { "12m": detail.monthlyTeuRecent } : {}),
        ...(detail.monthlyTeuPrior !== undefined ? { "12_24m": detail.monthlyTeuPrior } : {}),
      },
    } : {}),
    ...(detail.suppliers ? {
      suppliers_table: detail.suppliers.map((supplier) => ({
        supplier_name: supplier.name,
        ...(supplier.country ? { supplier_address_country: supplier.country } : {}),
        ...(supplier.shipments12m !== undefined ? { shipments_12m: supplier.shipments12m } : {}),
        ...(supplier.businessLength ? { business_length: supplier.businessLength } : {}),
        ...(supplier.isNew !== undefined ? { is_new_supplier: supplier.isNew } : {}),
      })),
    } : {}),
  }
  return {
    tenantId,
    slug: detail.slug,
    profileData,
    schemaVersion: "legacy-company-trade-detail",
    fetchedAt: detail.capturedAt,
    createdAt: detail.capturedAt,
    updatedAt: detail.capturedAt,
  }
}

interface CompanyTradeResolverInput {
  name: string
  website: string
  country: string
}

interface CompanyTradeResolverCandidate {
  slug: string
  title: string
  website: string
  totalShipments: number
}

export async function resolveCompanyTradeSlug(
  input: CompanyTradeResolverInput,
  context: SearchLeadsServerContext,
): Promise<{ slug?: string } | { error: ReturnType<typeof providerError> }> {
  const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
  if (!apiKey) {
    return { error: providerError("importyeti", "missing_config", "Customs data access is not configured.", false) }
  }
  if (!context.fetch) {
    return { error: providerError("importyeti", "provider_unavailable", "Customs company resolution is unavailable.", true) }
  }

  const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
  const attempts: Array<["name" | "website", string]> = []
  if (input.name) attempts.push(["name", input.name])
  if (input.website) attempts.push(["website", normalizeDomain(input.website) || input.website])

  const candidates = new Map<string, CompanyTradeResolverCandidate>()
  for (const [field, query] of attempts) {
    const searchUrl = new URL(`${baseUrl.replace(/\/+$/, "")}/v1.0/company/search`)
    // The endpoint ranks many regional and facility variants ahead of the canonical importer.
    // Search the complete bounded result set before scoring (Samsung America is outside the first 10).
    searchUrl.searchParams.set("page_size", "50")
    searchUrl.searchParams.set("offset", "0")
    searchUrl.searchParams.set(field, query)
    try {
      const response = await context.fetch(searchUrl, {
        method: "GET",
        headers: { "Accept": "application/json", "IYApiKey": apiKey },
      })
      const payload = recordValue(await safeJson(response))
      if (response.ok) {
        for (const candidate of companyTradeResolverCandidates(payload)) candidates.set(candidate.slug, candidate)
        continue
      }
      if (response.status === 404) continue
      const category = categoryForStatus(response.status)
      return {
        error: providerError(
          "importyeti",
          category,
          `Customs company resolution returned HTTP ${response.status}.`,
          retryableStatus(response.status),
          response.status,
          requestIdFromPayload(payload) ?? readRequestId(response),
        ),
      }
    } catch {
      return { error: providerError("importyeti", "provider_unavailable", "Customs company resolution is unavailable.", true) }
    }
  }
  return { slug: selectCompanyTradeResolverCandidate([...candidates.values()], input)?.slug }
}

function companyTradeResolverCandidates(payload: Record<string, unknown>): CompanyTradeResolverCandidate[] {
  const rawData = payload.data
  const rows = Array.isArray(rawData)
    ? rawData
    : arrayValue(recordValue(rawData).data)
  return rows.flatMap((value) => {
    const row = recordValue(value)
    const slug = normalizeImportYetiSlug(firstString(row, ["key", "company_link", "company_url", "slug"]))
    const title = firstString(row, ["title", "company_name", "name"])
    if (!slug || !title) return []
    return [{
      slug,
      title,
      website: firstString(row, ["website", "company_website", "domain"]),
      totalShipments: numberValue(row.totalShipments) ?? numberValue(row.total_shipments) ?? 0,
    }]
  })
}

function selectCompanyTradeResolverCandidate(
  candidates: CompanyTradeResolverCandidate[],
  input: CompanyTradeResolverInput,
): CompanyTradeResolverCandidate | undefined {
  const expectedDomain = normalizeDomain(input.website)
  const scored = candidates.flatMap((candidate) => {
    const candidateDomain = normalizeDomain(candidate.website)
    if (expectedDomain && candidateDomain && expectedDomain !== candidateDomain) return []
    const domainMatch = Boolean(expectedDomain && candidateDomain && expectedDomain === candidateDomain)
    const nameScore = fuzzyCompanyNameScore(input.name, candidate.title)
    // A shared corporate domain cannot override a clearly incompatible entity name.
    if (input.name && nameScore === undefined) return []
    if (!input.name && !domainMatch) return []
    return [{ candidate, score: (domainMatch ? 1_000 : 0) + (nameScore ?? 0) }]
  })
  scored.sort((left, right) => right.score - left.score
    || right.candidate.totalShipments - left.candidate.totalShipments
    || left.candidate.slug.localeCompare(right.candidate.slug))
  const first = scored[0]
  const second = scored[1]
  if (!first || (second && first.score - second.score < 5)) return undefined
  return first.candidate
}

export function fuzzyCompanyNameScore(expected: string, candidate: string): number | undefined {
  const expectedTokens = resolverCompanyNameTokens(expected)
  const candidateTokens = resolverCompanyNameTokens(candidate)
  if (!expectedTokens.length || !candidateTokens.length) return undefined
  const matched = expectedTokens.filter((expectedToken) => candidateTokens.some(
    (candidateToken) => companyTokenSimilarity(expectedToken, candidateToken) >= 0.8,
  ))
  if (matched.length !== expectedTokens.length) return undefined
  if (expectedTokens.length === 1 && companyTokenSimilarity(expectedTokens[0], candidateTokens[0] ?? "") < 1) {
    return undefined
  }
  const extras = Math.max(0, candidateTokens.length - expectedTokens.length)
  if (extras > 0) return undefined
  const exact = expectedTokens.join(" ") === candidateTokens.join(" ")
  return 100 + (exact ? 30 : 0)
}

function resolverCompanyNameTokens(value: string): string[] {
  const stop = new Set([
    "inc", "incorporated", "llc", "ltd", "limited", "co", "company", "corp", "corporation", "plc",
    "the", "usa", "us", "america", "american", "holdings", "holding", "group",
  ])
  const raw = normalizeName(value).split(/\s+/).filter(Boolean)
  const joined: string[] = []
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index]?.length === 1) {
      let compact = ""
      while (raw[index]?.length === 1) {
        compact += raw[index]
        index += 1
      }
      index -= 1
      if (compact) joined.push(compact)
    } else {
      joined.push(raw[index] ?? "")
    }
  }
  return joined.filter((token) => token && !stop.has(token))
}

function companyTokenSimilarity(left: string, right: string): number {
  if (left === right) return 1
  if (!left || !right || Math.min(left.length, right.length) < 4) return 0
  const distance = levenshteinDistance(left, right)
  return 1 - distance / Math.max(left.length, right.length)
}

function levenshteinDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex]
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        (current[rightIndex - 1] ?? 0) + 1,
        (previous[rightIndex] ?? 0) + 1,
        (previous[rightIndex - 1] ?? 0) + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[right.length] ?? right.length
}

export async function loadOrFetchTradeDetail(
  slug: string,
  context: SearchLeadsServerContext,
  projectCompany = true,
): Promise<TradeDetailLoadResult> {
  const clean = cleanString(slug).toLowerCase()
  if (!clean) return { error: providerError("importyeti", "validation_failed", "Company slug is required.", false) }
  const cached = await context.importYetiProfileRepository.getBySlug(clean)
  if (cached) return { snapshot: cached, cacheState: "durable_hit" }
  const legacy = await context.repository.getCompanyTradeDetail(clean)
  if (legacy) return { legacyDetail: legacy, cacheState: "durable_hit" }

  const key = `${context.actor.tenantId}:${clean}:${projectCompany}`
  const existing = detailFlights.get(key)
  if (existing) return existing

  const flight = (async () => {
    const rechecked = await context.importYetiProfileRepository.getBySlug(clean)
    if (rechecked) return { snapshot: rechecked, cacheState: "durable_hit" as const }
    const legacyRecheck = await context.repository.getCompanyTradeDetail(clean)
    if (legacyRecheck) return { legacyDetail: legacyRecheck, cacheState: "durable_hit" as const }
    return fetchSanitizePersistAndNormalize(clean, context, undefined, projectCompany)
  })().finally(() => detailFlights.delete(key))
  detailFlights.set(key, flight)
  return flight
}

export async function fetchSanitizePersistAndNormalize(
  slug: string,
  context: SearchLeadsServerContext,
  lastRefreshIdempotencyKey?: string,
  projectCompany = true,
): Promise<TradeDetailLoadResult> {
  const clean = cleanString(slug).toLowerCase()
  if (!clean) return { error: providerError("importyeti", "validation_failed", "Company slug is required.", false) }
  const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
  if (!apiKey) return { error: providerError("importyeti", "missing_config", "ImportYeti API key is required for trade detail.", false) }
  if (!context.fetch) return { error: providerError("importyeti", "provider_unavailable", "No server-side fetch implementation is available.", true) }

  const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/v1.0/company/${encodeURIComponent(clean)}`)
  const response = await context.fetch(url, { method: "GET", headers: { "Accept": "application/json", "IYApiKey": apiKey } })
  const payload = await safeJson(response)
  const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `importyeti-detail-${stableHash(clean)}`
  if (!response.ok) {
    return { error: providerError("importyeti", categoryForStatus(response.status), `ImportYeti company detail returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId) }
  }
  const observedAt = context.now()
  const profileData = sanitizeImportYetiProfileData(recordValue(payload).data)
  if (!profileData || Object.keys(profileData).length === 0) {
    return { error: providerError("importyeti", "record_not_found", `No trade detail found for ${clean}.`, false) }
  }
  const snapshot = await context.importYetiProfileRepository.upsertSuccessfulSnapshot({
    tenantId: context.actor.tenantId,
    slug: clean,
    profileData,
    schemaVersion: IMPORTYETI_COMPANY_PROFILE_SCHEMA_VERSION,
    requestId,
    requestCost: numberValue(recordValue(payload).requestCost),
    executionTime: cleanString(recordValue(payload).executionTime),
    ...(lastRefreshIdempotencyKey ? { lastRefreshIdempotencyKey } : {}),
    fetchedAt: observedAt,
  })
  const summary = normalizeCompleteImportYetiProfile({ slug: clean, profileData, now: observedAt }).profile.shipmentSummary
  if (projectCompany) await context.repository.updateCompanyTradeSnapshot(clean, {
    ...(summary.totalShipments !== undefined ? { shipments: summary.totalShipments } : {}),
    ...(summary.monthlyTeuRecent !== undefined ? { teu: Math.round(summary.monthlyTeuRecent) } : {}),
  }, observedAt)
  await context.repository.appendUsage(usageEntry({
    providerId: "importyeti",
    operation: "trade_company_detail",
    status: "completed",
    totalCallCount: 1,
    newCallCount: 1,
    cachedCallCount: 0,
    credits: numberValue(recordValue(payload).requestCost) ?? 1,
    requestId,
    now: observedAt,
  }))
  return { snapshot, cacheState: "miss" }
}

export function tradeDetailResponse(
  snapshot: ImportYetiCompanyProfileSnapshot,
  cacheState: TradeDetailCacheState,
  context: SearchLeadsServerContext,
): CompanyTradeDetailResponse {
  const detail = {
    ...normalizeCompleteImportYetiProfile({ slug: snapshot.slug, profileData: snapshot.profileData, now: context.now() }),
    capturedAt: snapshot.fetchedAt,
  }
  if (snapshot.salesBrief) detail.salesBrief = snapshot.salesBrief
  const response: CompanyTradeDetailResponse = {
    ok: true,
    detail,
    cacheState,
    fetchedAt: snapshot.fetchedAt,
    schemaVersion: snapshot.schemaVersion,
  }
  if (snapshot.requestCost !== undefined) response.requestCost = snapshot.requestCost
  return response
}

const salesBriefFlights = new Map<string, Promise<ImportYetiCompanyProfileSnapshot>>()

export async function ensureSalesBrief(
  snapshot: ImportYetiCompanyProfileSnapshot,
  context: SearchLeadsServerContext,
): Promise<ImportYetiCompanyProfileSnapshot> {
  if (snapshot.salesBrief || !cleanString(context.env.OPENAI_API_KEY)) return snapshot
  const key = `${context.actor.tenantId}:${snapshot.slug}:${snapshot.fetchedAt}`
  const existing = salesBriefFlights.get(key)
  if (existing) return existing

  const flight = (async () => {
    const detail = normalizeCompleteImportYetiProfile({
      slug: snapshot.slug,
      profileData: snapshot.profileData,
      now: context.now(),
    })
    const salesBrief = await generateImportYetiSalesBrief({
      detail,
      env: context.env,
      fetch: context.fetch,
      now: context.now(),
    })
    if (salesBrief.source !== "openai") return { ...snapshot, salesBrief }
    try {
      return await context.importYetiProfileRepository.saveSalesBrief({
        slug: snapshot.slug,
        expectedProfileFetchedAt: snapshot.fetchedAt,
        salesBrief,
      })
    } catch {
      return { ...snapshot, salesBrief }
    }
  })().finally(() => salesBriefFlights.delete(key))
  salesBriefFlights.set(key, flight)
  return flight
}


