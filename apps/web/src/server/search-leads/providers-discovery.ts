import { apolloBuyerVocabulary } from "../icp-provider-mapping"
import type { ProviderErrorCategory } from "../../lib/buyer-intelligence/contracts"
import type {
  CompanyCandidate,
  CompanyRecord,
  CompanyTradeStats,
  ProviderErrorBody,
  ProviderUsageEntry,
  SearchIcp,
  SearchJobInput,
  SearchLeadsServerContext,
  SearchSource,
} from "./contracts"
import { IMPORTYETI_DISCOVERY_RESULT_CAP } from "./contracts"
import {
  applyOutscraperContactsEnrichment,
  compactSocialLinks,
  normalizeOutscraperCompanies,
} from "./enrichment"
import {
  arrayValue,
  categoryForStatus,
  clampInt,
  cleanString,
  failedSource,
  firstString,
  normalizeDomain,
  normalizeName,
  normalizeProviderName,
  normalizeUrl,
  numberValue,
  providerError,
  providerPayloadStatus,
  readRequestId,
  recordValue,
  requestIdFromPayload,
  retryableStatus,
  safeJson,
  stableHash,
  uniqueStrings,
  unwrapRows,
  usageEntry,
} from "./shared"

export class SearchLeadProviderError extends Error {
  providerId: string
  category: ProviderErrorCategory
  retryable: boolean
  statusCode?: number
  requestId?: string

  constructor(input: ProviderErrorBody) {
    super(input.message)
    this.name = "SearchLeadProviderError"
    this.providerId = input.providerId
    this.category = input.category
    this.retryable = input.retryable
    this.statusCode = input.statusCode
    this.requestId = input.requestId
  }
}

// Preprocess a raw (often Chinese) find-customers query into English industry terms, a country, and
// a structured ICP (target decision-maker titles/seniority, employee ranges, industries, countries),
// so Apollo People discovery can target the right buyers precisely. English queries that already
// carry a country AND run in discovery-mode (the 猎影 fan-out) skip this — no added latency.
export async function normalizeSearchInputWithAI(input: SearchJobInput, context: SearchLeadsServerContext): Promise<SearchJobInput> {
  const apiKey = cleanString(context.env.OPENAI_API_KEY)
  if (!apiKey || !context.fetch) return input
  const hasNonAscii = [...`${input.query} ${input.buyerType ?? ""}`].some((ch) => ch.charCodeAt(0) > 127)
  if (!hasNonAscii && input.country && input.detailLevel === "discovery") return input // 猎影 fan-out fast-path

  const baseUrl = (cleanString(context.env.OPENAI_BASE_URL) || "https://api.openai.com").replace(/\/+$/u, "")
  const model = cleanString(context.env.OPENAI_MODEL) || "gpt-4o"
  const system = "你是 B2B 采购检索助手。把用户的自然语言找客户需求（可能是中文）解析成结构化的公司/决策人检索条件。只输出 JSON："
    + "{\"query\":简洁英文行业检索词,\"country\":主要目标国家英文名或''(城市→其所属国家,如芝加哥→United States),"
    + "\"location\":目标城市或州/地区的英文名或''(如芝加哥→'Chicago',仅在需求明确提到城市/地区时给出,否则''),"
    + "\"industryKeywords\":[英文行业关键词...],\"countries\":[所有目标国家英文名...],"
    + "\"personTitles\":[目标决策人英文职位,如'Purchasing Manager','Procurement Director','Head of Sourcing'(仅当需求提到采购/决策人角色时)],"
    + "\"seniorities\":[取自 owner,founder,c_suite,partner,vp,head,director,manager,senior 的值],"
    + "\"employeeRanges\":[Apollo 员工区间字符串,取自 '1,10','11,50','51,200','201,500','501,1000','1001,5000','5001,10000','10001'],"
    + "\"departments\":[如 operations,purchasing,supply_chain]}。未提到的用空数组或''。禁止出现中文。"
  const user = `原始需求：${input.query}${input.location ? `\n地点：${input.location}` : ""}${input.country ? `\n国家：${input.country}` : ""}`
  try {
    const response = await context.fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        max_completion_tokens: 600,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
    })
    if (!response.ok) return input
    const payload = await safeJson(response) as { choices?: { message?: { content?: string } }[] }
    const content = payload.choices?.[0]?.message?.content
    if (!content) return input
    const obj = recordValue(JSON.parse(content))
    const strArr = (v: unknown): string[] => Array.isArray(v) ? v.map(cleanString).filter((x): x is string => Boolean(x)).slice(0, 12) : []
    const englishQuery = cleanString(obj.query)
    const country = cleanString(obj.country)
    const translatedLocation = cleanString(obj.location)
    const icp: SearchIcp = {
      industryKeywords: strArr(obj.industryKeywords),
      countries: strArr(obj.countries),
      personTitles: strArr(obj.personTitles),
      seniorities: strArr(obj.seniorities),
      employeeRanges: strArr(obj.employeeRanges),
      departments: strArr(obj.departments),
    }
    const hasIcp = Object.values(icp).some((a) => a && a.length > 0)
    return {
      ...input,
      query: englishQuery && /[A-Za-z]/u.test(englishQuery) ? englishQuery : input.query,
      country: input.country || country || icp.countries?.[0] || undefined,
      // Preserve the requested city/region so it is passed to Apollo as a location filter AND matched
      // by the post-filter — otherwise a city-scoped query ("芝加哥轮胎") searches Apollo country-wide
      // but the post-filter demands the city → every result is dropped → 0 hits.
      location: cleanString(input.location) || translatedLocation || undefined,
      buyerType: input.buyerType && [...input.buyerType].some((ch) => ch.charCodeAt(0) > 127) ? undefined : input.buyerType,
      countries: input.countries?.length ? input.countries : icp.countries,
      icp: hasIcp ? mergeSearchIcp(input.icp, icp) : input.icp,
    }
  } catch {
    return input
  }
}

function mergeSearchIcp(base: SearchIcp | undefined, learned: SearchIcp): SearchIcp {
  if (!base) return learned
  const merged: SearchIcp = { ...base }
  for (const key of ["industryKeywords", "countries", "personTitles", "seniorities", "employeeRanges", "departments"] as const) {
    const values = [...(base[key] ?? []), ...(learned[key] ?? [])]
    if (values.length) merged[key] = [...new Set(values)]
  }
  if (!merged.annualPurchaseMin && learned.annualPurchaseMin) merged.annualPurchaseMin = learned.annualPurchaseMin
  return merged
}


export function createCompanyDiscoveryProvider(context: SearchLeadsServerContext, input: SearchJobInput) {
  const discoveryProvider = normalizeProviderName(context.env.COMPANY_DISCOVERY_PROVIDER, "")
  const apolloKey = cleanString(context.env.APOLLO_API_KEY)
  const outscraperKey = cleanString(context.env.OUTSCRAPER_API_KEY)
  const leadProvider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
  // Apollo People search (free) targets companies that HAVE the ICP's decision-maker role; otherwise
  // Apollo org search returns companies by industry.
  // 角色枚举与供应商词汇等价：前端现在只发 role，AI 归一化仍可能补出 personTitles。
  const hasBuyerIcp = Boolean(input.icp && (
    Boolean(apolloBuyerVocabulary(input.icp.role))
    || (input.icp.personTitles?.length ?? 0) > 0
    || (input.icp.seniorities?.length ?? 0) > 0
  ))
  const apollo = () => hasBuyerIcp ? createApolloPeopleDiscoveryProvider(context) : createApolloCompanyDiscoveryProvider(context)

  // Explicit single-provider override.
  if (discoveryProvider === "apollo") return apollo()
  if (discoveryProvider === "apollo-people") return createApolloPeopleDiscoveryProvider(context)
  if (discoveryProvider === "outscraper") return createOutscraperProvider(context)
  if (discoveryProvider === "importyeti") return createImportYetiCompanyProvider(context)

  // Default: run Apollo (B2B companies + decision-makers) AND Outscraper (local/SMB via Google Maps)
  // in PARALLEL and merge+dedupe — no intent routing; every search draws from both sources.
  const subs: DiscoverySubProvider[] = []
  if (apolloKey) subs.push(apollo())
  // Outscraper (Google Maps, paid) runs only for user-facing FULL searches — NOT the 猎影 discovery
  // fan-out (detailLevel="discovery"), which already aggregates ~100 real buyers from free Apollo.
  // This conserves the Outscraper balance while still giving manual searches both sources.
  if (outscraperKey && leadProvider === "outscraper" && input.detailLevel !== "discovery") subs.push(createOutscraperProvider(context))
  if (subs.length === 0) {
    if (cleanString(context.env.IMPORTYETI_API_KEY)) return createImportYetiCompanyProvider(context)
    return createOutscraperProvider(context)
  }
  if (subs.length === 1) return subs[0]
  return createParallelDiscoveryProvider(subs)
}

interface DiscoverySubProvider {
  search(input: SearchJobInput, jobId: string): Promise<{ companies: CompanyCandidate[]; source: SearchSource; usage: ProviderUsageEntry }>
}

// Runs several discovery providers concurrently and merges their companies (dedupe by domain, else
// normalized name). Tolerant: one provider failing doesn't fail the search; only if ALL fail do we
// rethrow. Returns the first successful provider's source as representative, with credits summed.
function createParallelDiscoveryProvider(subs: DiscoverySubProvider[]): DiscoverySubProvider {
  return {
    async search(input, jobId) {
      const settled = await Promise.allSettled(subs.map((p) => p.search(input, jobId)))
      const seen = new Set<string>()
      const companies: CompanyCandidate[] = []
      let source: SearchSource | undefined
      let usage: ProviderUsageEntry | undefined
      let credits = 0
      const errors: unknown[] = []
      for (const result of settled) {
        if (result.status === "rejected") { errors.push(result.reason); continue }
        if (!source) { source = result.value.source; usage = result.value.usage }
        credits += result.value.usage?.credits ?? 0
        for (const candidate of result.value.companies) {
          const key = candidate.domain || candidate.normalizedName
          if (!key || seen.has(key)) continue
          seen.add(key)
          companies.push(candidate)
        }
      }
      if (!source || !usage) {
        const providerErr = errors.find((e) => e instanceof SearchLeadProviderError)
        if (providerErr instanceof SearchLeadProviderError) throw providerErr
        throw new SearchLeadProviderError(providerError("discovery", "provider_unavailable", "All discovery providers failed.", true))
      }
      return { companies: companies.slice(0, input.limit), source, usage: { ...usage, credits } }
    },
  }
}

function createImportYetiCompanyProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("importyeti", "missing_config", "ImportYeti API key is required for trade-data buyer discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("importyeti", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
      const url = new URL(cleanString(context.env.IMPORTYETI_SEARCH_URL) || `${baseUrl.replace(/\/+$/, "")}/v1.0/powerquery/us-import/companies`)
      const resultLimit = Math.min(clampInt(input.limit, 1, 100), IMPORTYETI_DISCOVERY_RESULT_CAP)
      url.searchParams.set("page_size", String(resultLimit))
      setSearchParamIfMissing(url, "offset", "0")
      setSearchParamIfMissing(url, "product_description", buildTradeProductQuery(input))
      setSearchParamIfMissing(url, "supplier_country", "China")

      const response = await context.fetch(url, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "IYApiKey": apiKey,
        },
      })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `importyeti-${stableHash(`${jobId}:${input.query}`)}`
      if (!response.ok) throw new SearchLeadProviderError(providerError("importyeti", categoryForStatus(response.status), `ImportYeti buyer search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:importyeti:${requestId}`)}`,
        providerId: "importyeti",
        operation: "trade_buyer_discovery",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "ImportYeti trade-data response; retain normalized buyer evidence according to provider agreement.",
      }
      const creditCost = numberValue(context.env.IMPORTYETI_SEARCH_CREDIT_COST) ?? 1
      return {
        companies: normalizeImportYetiCompanies(payload, input)
          .slice(0, resultLimit)
          .map((company) => company.tradeStats ? { ...company, tradeCapturedAt: source.capturedAt } : company),
        source,
        usage: usageEntry({
          providerId: "importyeti",
          operation: "trade_buyer_discovery",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          credits: Math.max(creditCost, Math.ceil(resultLimit / 10) * creditCost),
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function createApolloCompanyDiscoveryProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.APOLLO_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("apollo", "missing_config", "Apollo API key is required for company discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("apollo", "provider_unavailable", "No server-side fetch implementation is available.", true))

      // Prefer a requested city/region (e.g. "Chicago") as the Apollo location filter so a city-scoped
      // query returns companies actually in that city; fall back to country.
      const location = apolloDiscoveryLocation(cleanString(input.location) || input.country)
      const tags = apolloDiscoveryKeywordTags(input)
      // Discovery is free (rate-limited, 0 credits). Apollo per_page max = 100 and the free plan
      // pages up to partial_results_limit (10000), so paginate to fill the requested target instead
      // of taking only page 1 (which returns partial ~40-90 rows). Lets 猎影 / manual search pull
      // hundreds–thousands of real companies per query.
      const target = clampInt(input.limit, 1, 10000)
      const maxPages = Math.min(100, Math.ceil(target / 40) + 3)
      const buildBody = (page: number, useFallback: boolean): Record<string, unknown> => {
        const payloadBody: Record<string, unknown> = { page, per_page: 100 }
        if (useFallback) payloadBody.q_keywords = tags.join(" ") || input.query.trim()
        else payloadBody.q_organization_keyword_tags = tags
        if (location) payloadBody.organization_locations = [location]
        return payloadBody
      }

      const call = async (payloadBody: Record<string, unknown>) => {
        const res = await context.fetch!("https://api.apollo.io/api/v1/mixed_companies/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json", "x-api-key": apiKey },
          body: JSON.stringify(payloadBody),
        })
        const parsed = await safeJson(res)
        if (!res.ok) throw new SearchLeadProviderError(providerError("apollo", categoryForStatus(res.status), `Apollo company search returned HTTP ${res.status}.`, retryableStatus(res.status), res.status, readRequestId(res) ?? undefined))
        return { res, parsed }
      }

      // Probe page 1 with curated tags; a curated tag may not exist for this term (0 hits), then
      // fall back to broad free-text search. GUARD: only fall back when the keyword is clean English
      // — a non-ASCII/empty keyword (untranslated Chinese) as q_keywords matches ~all companies
      // (e.g. "美国轮胎" → 7.4M generic firms), which is worse than returning nothing.
      const fallbackText = tags.join(" ") || input.query.trim()
      // Only free-text-fall-back for a SHORT clean English keyword. A long phrase as q_keywords
      // matches ~everything (e.g. "automotive seat stamping parts distributor" → 1.27M generic German
      // firms), which is far worse than the 0 the precise tag returned.
      const fallbackSafe = /[a-z]/iu.test(fallbackText)
        && ![...fallbackText].some((ch) => ch.charCodeAt(0) > 127)
        && fallbackText.split(/\s+/u).filter(Boolean).length <= 2
      let useFallback = false
      let latest = await call(buildBody(1, false))
      if (normalizeApolloCompanies(latest.parsed).length === 0 && fallbackSafe) {
        useFallback = true
        latest = await call(buildBody(1, true))
      }
      let apiCallCount = useFallback ? 2 : 1
      let response = latest.res
      let payload = latest.parsed
      const byKey = new Map<string, CompanyCandidate>()
      const collect = (parsed: unknown): number => {
        let added = 0
        for (const candidate of normalizeApolloCompanies(parsed)) {
          const key = (cleanString(candidate.domain) ?? cleanString(candidate.name) ?? "").toLowerCase()
          if (!key || byKey.has(key)) continue
          byKey.set(key, candidate)
          added += 1
        }
        return added
      }
      collect(payload)
      const totalPages = apolloTotalPages(payload)
      for (let page = 2; byKey.size < target && page <= Math.min(maxPages, totalPages); page += 1) {
        latest = await call(buildBody(page, useFallback))
        apiCallCount += 1
        response = latest.res
        payload = latest.parsed
        if (collect(payload) === 0) break // a page returned no new companies → pool exhausted
      }
      const companies = [...byKey.values()]
      const requestId = readRequestId(response) ?? `apollo-companies-${stableHash(`${jobId}:${input.query}:${input.country ?? ""}`)}`

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:apollo-companies:${requestId}`)}`,
        providerId: "apollo",
        operation: "organization_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Apollo organization search response; use according to provider terms.",
      }
      return {
        companies: companies.slice(0, target),
        source,
        usage: usageEntry({
          providerId: "apollo",
          operation: "organization_search",
          status: "completed",
          totalCallCount: apiCallCount,
          newCallCount: apiCallCount,
          cachedCallCount: 0,
          credits: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

// Apollo matches organizations by loose keyword tags. Strip only role-suffix filler
// (distributor/supplier/manufacturer/…) and keep the industry nouns (automotive/metal/stamping/…)
// so the tag stays meaningful; the provider free-text-falls-back when a tag isn't curated.
function apolloDiscoveryKeywordTags(input: SearchJobInput): string[] {
  // Prefer AI-derived clean industry keywords (single nouns like "tires", "tire") — these map to
  // real Apollo keyword tags. The raw query is often Chinese ("美国轮胎") or a verbose phrase
  // ("tire suppliers and distributors in the United States") that stop-word stripping mangles into a
  // non-existent tag ("tire in united states") → 0 hits → junk free-text fallback.
  const icpKeywords = (input.icp?.industryKeywords ?? [])
    .map((k) => cleanString(k))
    .filter((k): k is string => Boolean(k))
    // keep short, tag-like keywords (≤3 words) and drop generic location/role words
    .filter((k) => k.split(/\s+/u).length <= 3)
  if (icpKeywords.length > 0) {
    // Use the SINGLE cleanest keyword (shortest ≈ the core industry noun, e.g. "tires"). OR-ing
    // several ("tires" + "automotive tires" + …) broadens Apollo into adjacent/noisy results at
    // depth; one precise tag stays on-industry through deep pagination.
    const best = [...icpKeywords].sort((a, b) => a.length - b.length)[0]
    return best ? [best] : []
  }
  const stop = new Set(["precision", "distributor", "distributors", "supplier", "suppliers", "manufacturer", "manufacturers", "manufacturing", "importer", "importers", "exporter", "exporters", "wholesaler", "wholesalers", "vendor", "vendors", "company", "companies", "the", "and", "for", "of", "a", "in", "on", "at", "to", "united", "states", "usa", "parts", "oem", "rfq", "components", "component"])
  const words = (input.query || "").toLowerCase().split(/[^a-z0-9]+/u).filter((w) => w && !stop.has(w))
  // A 2-word core is much more likely to BE a real Apollo keyword tag ("automotive seat", "metal
  // stamping") than a 3-4 word phrase ("automotive seat stamping" → 0 hits → junk free-text). The
  // fan-out (猎影) feeds long derived phrases here, so keep it short.
  const core = words.slice(0, 2).join(" ").trim()
  const tags = [core || input.query.trim()]
  return uniqueStrings(tags.filter(Boolean)).slice(0, 2)
}

function apolloDiscoveryLocation(country: string | undefined): string | undefined {
  const value = cleanString(country)
  if (!value) return undefined
  return value
}

function apolloTotalPages(payload: unknown): number {
  const rec = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}
  const pag = rec.pagination && typeof rec.pagination === "object" ? (rec.pagination as Record<string, unknown>) : {}
  const n = Number(pag.total_pages)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1
}

function normalizeApolloCompanies(payload: unknown): CompanyCandidate[] {
  const root = recordValue(payload)
  const rawOrgs = [
    ...(Array.isArray(root.organizations) ? root.organizations : []),
    ...(Array.isArray(root.accounts) ? root.accounts : []),
  ]
  return rawOrgs
    .map((raw) => {
      const row = recordValue(raw)
      const name = firstString(row, ["name", "organization_name"])
      const website = firstString(row, ["website_url", "primary_domain", "domain"])
      const phoneObj = recordValue(row.primary_phone)
      return {
        name,
        normalizedName: normalizeName(name),
        domain: normalizeDomain(website),
        website: normalizeUrl(website),
        phone: firstString(row, ["phone", "sanitized_phone"]) || firstString(phoneObj, ["number", "sanitized_number"]) || undefined,
        address: firstString(row, ["street_address", "raw_address"]) || undefined,
        country: firstString(row, ["country", "organization_country"]) || undefined,
        state: firstString(row, ["state"]) || undefined,
        city: firstString(row, ["city"]) || undefined,
        category: firstString(row, ["industry"]) || undefined,
        industry: firstString(row, ["industry"]) || undefined,
        employees: numberValue(row.estimated_num_employees),
        foundedYear: numberValue(row.founded_year),
        description: firstString(row, ["short_description"]) || undefined,
      } satisfies CompanyCandidate
    })
    .filter((company) => company.name)
    .filter((company) => !APOLLO_JUNK_NAMES.has(company.normalizedName))
}

// Broad free-text fallback occasionally surfaces mega-caps unrelated to the industry query.
const APOLLO_JUNK_NAMES = new Set(["google", "facebook", "meta", "linkedin", "amazon", "microsoft", "apple", "youtube", "instagram", "twitter", "tiktok", "alibaba", "indeed", "yelp"])

const APOLLO_DEFAULT_BUYER_TITLES = ["Purchasing Manager", "Procurement Manager", "Sourcing Manager", "Supply Chain Manager", "Head of Purchasing", "Procurement Director", "Buyer"]

// Apollo People search (mixed_people/api_search) is FREE (counts against the request rate limit, not
// email credits) and lets us target companies by ICP: decision-maker titles + seniority + country +
// employee range + industry. We dedupe each person's organization into a company candidate — so the
// result is "companies that have the target buyer role", far more precise than keyword org-search.
function createApolloPeopleDiscoveryProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.APOLLO_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("apollo", "missing_config", "Apollo API key is required for people discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("apollo", "provider_unavailable", "No server-side fetch implementation is available.", true))
      const icp = input.icp ?? {}
      // 内部角色枚举 → Apollo 词汇。AI 归一化补出来的 personTitles 优先（它更贴合具体查询），
      // 没有时才用角色映射表，两者都没有才落到默认买家职位。
      const roleVocabulary = apolloBuyerVocabulary(icp.role)

      const body: Record<string, unknown> = {
        page: 1,
        per_page: clampInt(input.limit, 1, 100),
        person_titles: icp.personTitles?.length
          ? icp.personTitles
          : roleVocabulary?.personTitles.length
            ? roleVocabulary.personTitles
            : APOLLO_DEFAULT_BUYER_TITLES,
      }
      const seniorities = icp.seniorities?.length ? icp.seniorities : roleVocabulary?.seniorities ?? []
      if (seniorities.length) body.person_seniorities = seniorities
      const locations = icp.countries?.length ? icp.countries : (input.country ? [input.country] : [])
      if (locations.length) body.organization_locations = locations
      if (icp.employeeRanges?.length) body.organization_num_employees_ranges = icp.employeeRanges
      const industry = icp.industryKeywords?.length ? icp.industryKeywords : apolloDiscoveryKeywordTags(input)
      if (industry.length) body.q_organization_keyword_tags = industry

      const response = await context.fetch("https://api.apollo.io/api/v1/mixed_people/api_search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json", "x-api-key": apiKey },
        body: JSON.stringify(body),
      })
      const requestId = readRequestId(response) ?? `apollo-people-${stableHash(`${jobId}:${input.query}`)}`
      const payload = await safeJson(response)
      if (!response.ok) throw new SearchLeadProviderError(providerError("apollo", categoryForStatus(response.status), `Apollo people search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:apollo-people:${requestId}`)}`,
        providerId: "apollo",
        operation: "people_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Apollo people search response; use according to provider terms.",
      }
      return {
        companies: normalizeApolloPeopleCompanies(payload).slice(0, input.limit),
        source,
        usage: usageEntry({
          providerId: "apollo",
          operation: "people_search",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          credits: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

// Dedupe each matched person's organization into a distinct company candidate.
function normalizeApolloPeopleCompanies(payload: unknown): CompanyCandidate[] {
  const root = recordValue(payload)
  const people = Array.isArray(root.people) ? root.people : Array.isArray(root.contacts) ? root.contacts : []
  const byKey = new Map<string, CompanyCandidate>()
  for (const raw of people) {
    const person = recordValue(raw)
    const org = recordValue(person.organization)
    const name = firstString(org, ["name", "organization_name"])
    if (!name || APOLLO_JUNK_NAMES.has(normalizeName(name))) continue
    const website = firstString(org, ["website_url", "primary_domain", "domain"])
    const phoneObj = recordValue(org.primary_phone)
    const role = firstString(person, ["title"])
    const candidate: CompanyCandidate = {
      name,
      normalizedName: normalizeName(name),
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      phone: firstString(org, ["phone", "sanitized_phone"]) || firstString(phoneObj, ["number", "sanitized_number"]) || undefined,
      country: firstString(org, ["country", "organization_country"]) || undefined,
      state: firstString(org, ["state"]) || undefined,
      city: firstString(org, ["city"]) || undefined,
      category: firstString(org, ["industry"]) || undefined,
      industry: firstString(org, ["industry"]) || undefined,
      employees: numberValue(org.estimated_num_employees),
      // Capture that a target decision-maker role exists at this company (the reason it matched).
      description: role ? `采购决策人角色：${role}` : undefined,
    }
    const key = candidate.domain || candidate.normalizedName
    if (!byKey.has(key)) byKey.set(key, candidate)
  }
  return [...byKey.values()]
}

export function createOutscraperProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: Array<Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">>
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
      if (provider !== "outscraper") {
        throw new SearchLeadProviderError(providerError("outscraper", "missing_config", "Live customer search requires LEAD_SEARCH_PROVIDER=outscraper and OUTSCRAPER_API_KEY.", false))
      }
      const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("outscraper", "missing_config", "Outscraper API key is required for live Customer Search.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.outscraper.cloud/google-maps-search")
      url.searchParams.set("query", buildMapsQuery(input))
      url.searchParams.set("async", "false")
      url.searchParams.set("limit", String(clampInt(input.limit, 1, 100)))
      const region = outscraperRegion(input.country)
      if (region) url.searchParams.set("region", region)
      url.searchParams.set("fields", "place_id,name,full_address,city,state,country,site,phone,type,rating,reviews")
      applyOutscraperContactsEnrichment(url, context.env)

      const response = await context.fetch(url, { headers: { "X-API-KEY": apiKey } })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `maps-${stableHash(`${jobId}:${input.query}`)}`
      if (response.status === 202 || providerPayloadStatus(payload) === "pending") {
        throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "Outscraper Google Maps search is still pending. Retry after the provider finishes the job.", true, undefined, requestId))
      }
      if (response.status === 204 || providerPayloadStatus(payload) === "failure") {
        throw new SearchLeadProviderError(providerError("outscraper", "record_not_found", "Outscraper Google Maps search returned no completed results.", false, 404, requestId))
      }
      if (!response.ok) throw new SearchLeadProviderError(providerError("outscraper", categoryForStatus(response.status), `Outscraper Google Maps search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:outscraper:${requestId}`)}`,
        providerId: "outscraper",
        operation: "google_maps_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.",
      }
      return {
        companies: normalizeOutscraperCompanies(payload),
        source,
        usage: usageEntry({
          providerId: "outscraper",
          operation: "google_maps_search",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
    async verifyCompany(
      company: CompanyCandidate,
      input: SearchJobInput,
      jobId: string,
    ): Promise<{
      company?: CompanyCandidate
      source?: SearchSource
      usage?: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
      if (provider !== "outscraper") return {}
      const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
      if (!apiKey) return { source: failedSource("outscraper", "business_verification", "missing_config", jobId, context) }
      if (!context.fetch) throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.outscraper.cloud/google-maps-search")
      url.searchParams.set("query", buildCompanyVerificationQuery(company, input))
      url.searchParams.set("async", "false")
      url.searchParams.set("limit", "1")
      const region = outscraperRegion(company.country || input.country)
      if (region) url.searchParams.set("region", region)
      url.searchParams.set("fields", "place_id,name,full_address,city,state,country,site,phone,type,rating,reviews")
      applyOutscraperContactsEnrichment(url, context.env)

      const response = await context.fetch(url, { headers: { "X-API-KEY": apiKey } })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `maps-verify-${stableHash(`${jobId}:${company.name}`)}`
      if (response.status === 202 || providerPayloadStatus(payload) === "pending") {
        throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "Outscraper company verification is still pending. Retry after the provider finishes the job.", true, undefined, requestId))
      }
      if (response.status === 204 || providerPayloadStatus(payload) === "failure") {
        return {
          source: failedSource("outscraper", "business_verification", "record_not_found", `${jobId}:${company.name}`, context),
        }
      }
      if (!response.ok) throw new SearchLeadProviderError(providerError("outscraper", categoryForStatus(response.status), `Outscraper company verification returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:outscraper-verify:${requestId}:${company.name}`)}`,
        providerId: "outscraper",
        operation: "business_verification",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Outscraper Google Maps API response; retain only normalized business verification fields permitted by provider agreement.",
      }
      return {
        company: normalizeOutscraperCompanies(payload)[0],
        source,
        usage: usageEntry({
          providerId: "outscraper",
          operation: "business_verification",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function normalizeImportYetiCompanies(payload: unknown, input: SearchJobInput): CompanyCandidate[] {
  return unwrapRows(payload).map((raw) => {
    const row = recordValue(raw)
    const name = firstString(row, [
      "title",
      "company_name",
      "consignee_name",
      "buyer_name",
      "importer_name",
      "name",
      "key",
    ])
    const website = firstString(row, ["company_website", "website", "site", "domain", "company_domain"])
      || importYetiTopKeys(row.company_website, 1)[0] || ""
    const address = firstString(row, ["company_address", "full_address", "address", "location"])
      || importYetiTopKeys(row.company_address, 1)[0] || ""
    const normalizedName = normalizeName(name)
    const importYetiSlug = resolveImportYetiSlug(row)
    return {
      name,
      normalizedName,
      importYetiSlug,
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      address,
      phone: firstString(row, ["company_main_phone_number", "phone", "phone_number"]),
      country: firstString(row, ["company_country", "country", "consignee_country"]) || input.country || "United States",
      state: firstString(row, ["company_state", "state", "region"]) || stateFromAddress(address),
      city: firstString(row, ["company_city", "city"]) || cityFromAddress(address),
      category: firstString(row, ["buyer_type", "category", "industry"]) || input.buyerType || "Importer / buyer",
      tradeStats: normalizeImportYetiTradeStats(row),
    }
  }).filter((company) => company.name)
}

/** ImportYeti returns faceted fields as [{ key, doc_count }] lists ranked by frequency. */
function importYetiTopKeys(value: unknown, limit: number): string[] {
  const keys = arrayValue(value)
    .map((item) => typeof item === "string" ? item : cleanString(recordValue(item).key))
    .map(cleanString)
    .filter(Boolean)
  return uniqueStrings(keys).slice(0, limit)
}

function normalizeImportYetiTradeStats(row: Record<string, unknown>): CompanyTradeStats | undefined {
  const shipments = numberValue(row.total_shipments)
  const matchedShipments = numberValue(row.doc_count)
  const teu = numberValue(row.teu)
  const products = importYetiTopKeys(row.product_description, 4)
  const hsCodes = importYetiTopKeys(row.hs_code, 4)
  const originPorts = importYetiTopKeys(row.shipping_port ?? row.exit_ports, 4)
  const entryPorts = importYetiTopKeys(row.port_of_entry ?? row.entry_ports, 4)
  const hasAny = shipments || matchedShipments || teu
    || products.length || hsCodes.length || originPorts.length || entryPorts.length
  if (!hasAny) return undefined
  return {
    shipments,
    matchedShipments,
    teu: teu !== undefined ? Math.round(teu) : undefined,
    products: products.length ? products : undefined,
    hsCodes: hsCodes.length ? hsCodes : undefined,
    originPorts: originPorts.length ? originPorts : undefined,
    entryPorts: entryPorts.length ? entryPorts : undefined,
  }
}


function buildMapsQuery(input: SearchJobInput): string {
  return [input.query, input.location, input.country].map(cleanString).filter(Boolean).join(" ")
}

function buildTradeProductQuery(input: SearchJobInput): string {
  const raw = cleanString(input.query)
  const normalized = normalizeName(raw)
  if (/hvac|air conditioner|air conditioning|a\/c|heating ventilation/.test(normalized)) return "HVAC air conditioning equipment"
  if (/auto|automotive|car part|vehicle|chassis|suspension|brake|control arm/.test(normalized)) return "automotive replacement parts"
  if (/bearing|bearings/.test(normalized)) return "industrial bearings"
  if (/fastener|screw|bolt|nut|hardware/.test(normalized)) return "industrial fasteners hardware"
  if (/led|lighting|light fixture|lamp/.test(normalized)) return "LED lighting products"
  if (/storage|organizer|organiser|container|box|rack/.test(normalized)) return "storage organizer products"

  const locationWords = [
    input.location,
    input.country,
    "united states",
    "usa",
    "us",
    "america",
    "arkansas",
    "california",
    "texas",
    "florida",
    "ohio",
    "michigan",
    "illinois",
    "pennsylvania",
    "connecticut",
    "new york",
    "little rock",
    "los angeles",
    "dallas",
    "houston",
    "chicago",
    "miami",
    "detroit",
    "philadelphia",
  ].map(cleanString).filter(Boolean)
  let cleaned = raw
  for (const location of locationWords) {
    cleaned = cleaned.replace(new RegExp(escapeRegExp(location), "gi"), " ")
  }
  cleaned = cleaned
    .replace(/\b(distributors?|importers?|buyers?|wholesalers?|manufacturers?|companies?|suppliers?|need|looking|search|find|with|near|around|in|for|and|or|the|to|of)\b/gi, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.split(/\s+/).slice(0, 6).join(" ") || raw
}

function buildCompanyVerificationQuery(company: CompanyCandidate, input: SearchJobInput): string {
  return [
    company.name,
    company.city || input.location,
    company.state,
    company.country || input.country,
    company.domain,
  ].map(cleanString).filter(Boolean).join(" ")
}

function setSearchParamIfMissing(url: URL, key: string, value: string): void {
  if (!url.searchParams.has(key)) url.searchParams.set(key, value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function mergeCompanyCandidate(primary: CompanyCandidate, verification: CompanyCandidate | undefined): CompanyCandidate {
  if (!verification || !isCompanyVerificationMatch(primary, verification)) return primary
  const merged: CompanyCandidate = {
    ...primary,
    importYetiSlug: primary.importYetiSlug || verification.importYetiSlug,
    domain: verification.domain || primary.domain,
    website: verification.website || primary.website,
    phone: verification.phone || primary.phone,
    address: verification.address || primary.address,
    country: verification.country || primary.country,
    state: verification.state || primary.state,
    city: verification.city || primary.city,
    category: verification.category || primary.category,
    rating: verification.rating ?? primary.rating,
    reviewCount: verification.reviewCount ?? primary.reviewCount,
    socialLinks: compactSocialLinks({ ...verification.socialLinks, ...primary.socialLinks }),
    tradeStats: primary.tradeStats ?? verification.tradeStats,
  }
  return {
    ...merged,
    name: primary.name || verification.name,
    normalizedName: normalizeName(primary.name || verification.name),
  }
}

function resolveImportYetiSlug(row: Record<string, unknown>): string | undefined {
  const explicitSlug = normalizeImportYetiSlug(
    firstString(row, ["importYetiSlug", "import_yeti_slug", "company_slug", "slug", "company_key"]),
  )
  if (explicitSlug) return explicitSlug

  const linkedSlug = normalizeImportYetiSlug(
    firstString(row, ["company_link", "company_url", "url", "link", "href"]),
  )
  if (linkedSlug) return linkedSlug

  // PowerQuery's live faceted shape can expose only a human-readable company key. ImportYeti's
  // detail route uses the corresponding URL slug, so preserve the connection for those rows.
  return slugifyImportYetiCompanyName(firstString(row, [
    "title",
    "company_name",
    "consignee_name",
    "buyer_name",
    "importer_name",
    "name",
    "key",
  ]))
}

function slugifyImportYetiCompanyName(value: string | undefined): string | undefined {
  const slug = cleanString(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return slug && /[a-z]/.test(slug) ? slug : undefined
}

export function normalizeImportYetiSlug(value: string | undefined): string | undefined {
  const clean = cleanString(value)
  if (!clean) return undefined
  const withoutQuery = clean.split(/[?#]/)[0]?.replace(/\/+$/, "") || clean
  const companyPathMatch = withoutQuery.match(/(?:^|\/)company\/([^/]+)$/i)
  const candidate = companyPathMatch?.[1] || (withoutQuery.includes("/") ? withoutQuery.split("/").filter(Boolean).pop() : withoutQuery)
  const slug = cleanString(candidate).toLowerCase()
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && /[a-z]/.test(slug) ? slug : undefined
}

function isCompanyVerificationMatch(primary: CompanyCandidate, verification: CompanyCandidate): boolean {
  const primaryDomain = normalizeDomain(primary.domain || primary.website)
  const verificationDomain = normalizeDomain(verification.domain || verification.website)
  if (primaryDomain && verificationDomain && primaryDomain === verificationDomain) return true
  const primaryName = normalizeName(primary.name)
  const verificationName = normalizeName(verification.name)
  if (!primaryName || !verificationName) return false
  if (primaryName === verificationName) return true
  const primaryTokens = significantNameTokens(primaryName)
  const verificationTokens = significantNameTokens(verificationName)
  if (!primaryTokens.length || !verificationTokens.length) return false
  const overlap = primaryTokens.filter((token) => verificationTokens.includes(token)).length
  return overlap >= Math.min(2, primaryTokens.length, verificationTokens.length)
}

function significantNameTokens(value: string): string[] {
  const stop = new Set(["inc", "llc", "ltd", "co", "company", "corp", "corporation", "the", "usa", "us"])
  return value
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ""))
    .filter((token) => token.length > 2 && !stop.has(token))
}

export function shouldSkipCompanyCandidate(company: CompanyCandidate, input: SearchJobInput): boolean {
  const searchText = normalizeName([input.query, input.buyerType].filter(Boolean).join(" "))
  const companyText = normalizeName([company.name, company.category].filter(Boolean).join(" "))
  const logisticsAllowed = /logistics|freight|shipping|carrier|transport|forwarder|warehouse/.test(searchText)
  if (!logisticsAllowed && /freight|shipping|logistics|carrier|transport|trucking|forwarder|customs broker|brokerage/.test(companyText)) {
    return true
  }
  const retailAllowed = /retail|retailer|big box|supermarket|marketplace|amazon|walmart|wal mart|target|costco|home depot|lowe/.test(searchText)
  if (!retailAllowed && /retailer|supermarket|department store|big box|marketplace|\bwal\s*mart\b|\bwalmart\b|\bamazon\b|\btarget\b|\bcostco\b|\bdollar general\b|\bhome depot\b|\blowes\b|\blowe's\b/.test(companyText)) {
    return true
  }
  return !matchesRequestedLocation(company, input)
}

function matchesRequestedLocation(company: CompanyCandidate, input: SearchJobInput): boolean {
  const requested = normalizeName([input.location, input.query].filter(Boolean).join(" "))
  if (!requested) return true
  const requestedCountry = normalizeName(input.country ?? "")
  const country = normalizeName(company.country ?? "")
  if (requestedCountry && country && !countriesMatch(country, requestedCountry)) return false
  const state = normalizeName(company.state ?? "")
  const city = normalizeName(company.city ?? "")
  const address = normalizeName(company.address ?? "")
  const targetStates = [
    ["arkansas", "ar"],
    ["california", "ca"],
    ["texas", "tx"],
    ["florida", "fl"],
    ["new york", "ny"],
    ["ohio", "oh"],
    ["michigan", "mi"],
    ["illinois", "il"],
    ["pennsylvania", "pa"],
    ["connecticut", "ct"],
    ["ontario", "on"],
    ["quebec", "qc"],
    ["british columbia", "bc"],
    ["alberta", "ab"],
  ]
  const requestedState = targetStates.find(([name, abbr]) => requested.includes(name) || requested.split(" ").includes(abbr))
  // Only reject an EXPLICIT mismatch. Apollo org-search rows often omit city/state, and when a city/
  // region is requested it is already passed to Apollo as a location filter — so missing local fields
  // should NOT drop the row (that dropped every result for city-scoped queries like "芝加哥轮胎").
  if (requestedState && (state || address) && !requestedState.some((token) => state === token || state.includes(token) || address.includes(token))) {
    return false
  }
  const cityHints = ["little rock", "dallas", "los angeles", "chicago", "houston", "miami", "detroit", "philadelphia", "new york", "toronto", "vancouver", "montreal", "calgary", "ottawa"]
  const requestedCity = cityHints.find((hint) => requested.includes(hint))
  if (requestedCity && (city || address) && !city.includes(requestedCity) && !address.includes(requestedCity)) {
    return false
  }
  return true
}

function countriesMatch(candidate: string, requested: string): boolean {
  const aliases: Record<string, string[]> = {
    "united states": ["united states", "usa", "us", "u s", "u s a"],
    "canada": ["canada", "ca"],
    "mexico": ["mexico", "mx"],
  }
  const requestedAliases = aliases[requested] ?? [requested]
  return requestedAliases.some((alias) => candidate === alias || candidate.includes(alias))
}

function outscraperRegion(country: string | undefined): string | undefined {
  const normalized = normalizeName(country ?? "")
  if (!normalized) return undefined
  if (normalized === "united states" || normalized === "usa" || normalized === "us") return "us"
  if (normalized === "canada") return "ca"
  if (normalized === "mexico") return "mx"
  return undefined
}


function cityFromAddress(value: string): string {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.length >= 3 ? parts[parts.length - 3] : ""
}

function stateFromAddress(value: string): string {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2] : ""
}


