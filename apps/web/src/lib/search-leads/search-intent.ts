import { createHash } from "node:crypto"
import {
  providerSearchPlanSchema,
  searchIntentV1Schema,
  type ProviderSearchPlan,
  type SearchIntentV1,
} from "../../../../../packages/contracts/src/search-intent-v1"

export type CompiledProviderSearchRequest = {
  providerId: "outscraper" | "importyeti" | "apollo"
  requestFingerprint: string
  request: Record<string, unknown>
}

export interface CompiledProviderSearchPlan {
  plan: ProviderSearchPlan
  requests: CompiledProviderSearchRequest[]
}

type KnownLocation = NonNullable<SearchIntentV1["location"]>

const knownLocations: Array<{ pattern: RegExp; location: KnownLocation }> = [
  { pattern: /\btoronto\b(?:\s*,?\s*ontario)?/i, location: { city: "Toronto", region: "Ontario", country: "CA" } },
  { pattern: /\bvancouver\b/i, location: { city: "Vancouver", region: "British Columbia", country: "CA" } },
  { pattern: /\bmontreal\b|\bmontréal\b/i, location: { city: "Montreal", region: "Quebec", country: "CA" } },
  { pattern: /\blittle rock\b/i, location: { city: "Little Rock", region: "Arkansas", country: "US" } },
  { pattern: /\bdallas\b/i, location: { city: "Dallas", region: "Texas", country: "US" } },
  { pattern: /\blos angeles\b|\bla\b/i, location: { city: "Los Angeles", region: "California", country: "US" } },
  { pattern: /\bchicago\b/i, location: { city: "Chicago", region: "Illinois", country: "US" } },
  { pattern: /\bhouston\b/i, location: { city: "Houston", region: "Texas", country: "US" } },
  { pattern: /\bmiami\b/i, location: { city: "Miami", region: "Florida", country: "US" } },
  { pattern: /\bnew york\b/i, location: { city: "New York", region: "New York", country: "US" } },
]

const productAliases: Array<{ pattern: RegExp; term: string; businessType: string }> = [
  { pattern: /\btires?\b/i, term: "tires", businessType: "tire_shop" },
  { pattern: /\blaundromats?\b/i, term: "laundromats", businessType: "laundromat" },
]

export function parseSearchIntentV1(rawQuery: string, requestedDisplayLimit: number): SearchIntentV1 {
  const clean = rawQuery.trim().replace(/\s+/g, " ")
  const location = resolveKnownLocation(clean)
  const productTerms = normalizeProductTerms(removeLocationAndFillers(clean, location))

  return searchIntentV1Schema.parse({
    version: "v1",
    rawQuery: clean,
    productTerms,
    businessTypes: businessTypesFor(productTerms),
    ...(location ? { location } : {}),
    buyerTypes: inferBuyerTypes(clean),
    contactRoles: inferContactRoles(clean),
    requestedDisplayLimit,
    sourcePolicy: "all_enabled_required",
  })
}

export function compileProviderSearchPlan(intent: SearchIntentV1): ProviderSearchPlan {
  const requests = providerRequests(intent)
  return providerSearchPlanSchema.parse({
    intent: searchIntentV1Schema.parse(intent),
    requests: requests.map(({ providerId, requestFingerprint }) => ({ providerId, requestFingerprint })),
  })
}

export function compileProviderExecutionPlan(intent: SearchIntentV1): CompiledProviderSearchPlan {
  const requests = providerRequests(intent)
  return { plan: compileProviderSearchPlan(intent), requests }
}

function providerRequests(intent: SearchIntentV1): CompiledProviderSearchRequest[] {
  const product = intent.productTerms.join(" ")
  const location = formatLocation(intent.location)
  const outscraperCategory = intent.businessTypes[0]?.replace(/_/g, " ") ?? product
  const requests: Array<[CompiledProviderSearchRequest["providerId"], Record<string, unknown>]> = [
    ["outscraper", { query: [outscraperCategory, location].filter(Boolean).join(" in "), limit: intent.requestedDisplayLimit }],
    ["importyeti", { product_description: product, ...explicitSupplierCountry(intent.rawQuery) }],
    ["apollo", {
      organization_keyword: product,
      ...(location ? { organization_locations: [formatLocation(intent.location, true)] } : {}),
      ...(intent.contactRoles.length ? { person_titles: intent.contactRoles } : {}),
    }],
  ]

  return requests.map(([providerId, request]) => ({
      providerId,
      request,
      requestFingerprint: fingerprint({ providerId, request }),
    }))
}

function resolveKnownLocation(query: string): KnownLocation | undefined {
  const city = knownLocations.find(({ pattern }) => pattern.test(query))?.location
  if (city) return city
  const country = supplierCountryMatch(query) ? undefined : query.match(/\b(canada|united states|usa|mexico|vietnam|germany|poland)\b/i)?.[1]?.toLowerCase()
  const countryCodes: Record<string, string> = { canada: "CA", "united states": "US", usa: "US", mexico: "MX", vietnam: "VN", germany: "DE", poland: "PL" }
  return country ? { country: countryCodes[country] } : undefined
}

function removeLocationAndFillers(query: string, location: KnownLocation | undefined): string {
  let result = query
  if (location) {
    if (location.city) result = result.replace(new RegExp(`\\b${escapeRegExp(location.city)}\\b`, "gi"), " ")
    if (location.region) result = result.replace(new RegExp(`\\b${escapeRegExp(location.region)}\\b`, "gi"), " ")
    if (location.country) {
      const countryNames: Record<string, string> = { CA: "canada", US: "united states|usa", MX: "mexico", VN: "vietnam", DE: "germany", PL: "poland" }
      result = result.replace(new RegExp(`\\b(?:${countryNames[location.country] ?? escapeRegExp(location.country)})\\b`, "gi"), " ")
    }
  }
  return result
    .replace(/\b(need|needs|looking for|find|search for|only|with|who|that|are|is|business(?:es)?|located|in|near|around|from)\b/gi, " ")
    .replace(/\b(owners?|founders?|presidents?|purchasing managers?|procurement managers?|sourcing managers?|buyers?|contacts?)\b/gi, " ")
    .replace(/\b(?:under|less than|over|more than|<|>)\s*\d+\s*(?:employees?|people|staff)\b/gi, " ")
    .replace(/\s+/g, " ").trim()
}

function normalizeProductTerms(value: string): string[] {
  const matched = productAliases.filter(({ pattern }) => pattern.test(value)).map(({ term }) => term)
  if (matched.length) return [...new Set(matched)]
  const fallback = value.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim()
  return [fallback || "目标客户"]
}

function businessTypesFor(productTerms: string[]): string[] {
  return productTerms.flatMap((term) => productAliases.find(({ term: candidate }) => candidate === term)?.businessType ?? [])
}

function inferBuyerTypes(query: string): string[] {
  if (/\b(owner|owners|founder|founders|president|presidents)\b|老板|创始人/i.test(query)) return ["owner_led"]
  if (/\b(procurement|purchasing|sourcing|buyer|buyers)\b|采购/i.test(query)) return ["procurement"]
  if (/\b(operations|operator|manager|managers)\b|运营/i.test(query)) return ["operations"]
  return []
}

function inferContactRoles(query: string): string[] {
  if (/\b(owner|owners|founder|founders|president|presidents)\b|老板|创始人/i.test(query)) return ["Owner / Founder"]
  if (/\b(procurement|purchasing|sourcing|buyer|buyers)\b|采购/i.test(query)) return ["Purchasing / Procurement"]
  if (/\b(operations|operator|manager|managers)\b|运营/i.test(query)) return ["Operations Manager"]
  return []
}

function explicitSupplierCountry(query: string): Record<string, string> {
  const match = supplierCountryMatch(query)
  if (!match) return {}
  const countries: Record<string, string> = { canada: "CA", "united states": "US", usa: "US", mexico: "MX", vietnam: "VN", germany: "DE", poland: "PL" }
  return { supplier_country: countries[match[1].toLowerCase()] }
}

function supplierCountryMatch(query: string): RegExpMatchArray | null {
  return query.match(/\bsupplier(?:s)?\s+(?:in|from)\s+(canada|united states|usa|mexico|vietnam|germany|poland)\b/i)
}

function formatLocation(location: SearchIntentV1["location"], includeCountry = false): string | undefined {
  if (!location) return undefined
  return [location.city, location.region, ...(includeCountry ? [location.country] : [])].filter(Boolean).join(", ")
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
