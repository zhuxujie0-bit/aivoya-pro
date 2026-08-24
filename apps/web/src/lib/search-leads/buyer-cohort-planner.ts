import {
  searchIntentV2Schema,
  type OfferProfileV2,
  type SearchIntentV2,
} from "../../../../../packages/contracts/src/search-intent-v2.js"

import { buyerCohortTaxonomy, type BuyerCohortTaxonomyEntry } from "./buyer-cohort-taxonomy.js"

type BuyerArchetypeV2 = SearchIntentV2["variants"][number]["buyerArchetype"]

type NormalizedLeadQuery = {
  rawQuery: string
  productPhrase: string
  location?: SearchIntentV2["location"]
}

export class BuyerCohortPlanningError extends Error {
  constructor(message = "A meaningful offer is required") {
    super(message)
    this.name = "BuyerCohortPlanningError"
  }
}

const fillerPattern = /\b(need|needs|looking for|find|search for|only|with|who|that|are|is|business(?:es)?|company|companies|located|in|near|around|from|for)\b/gi
const fillerTermPattern = /\b(need|needs|looking|for|find|search|only|with|who|that|are|is|business(?:es)?|company|companies|located|in|near|around|from|for)\b/i
const cohortWord = "buyers?|distributors?|importers?|wholesalers?|suppliers?"
const leadingCohortRequestPattern = new RegExp(`^(?:(?:need|needs|looking for|find|search for)\\s+)?(?:${cohortWord})\\s+(?:of|for)\\s+`, "i")
const trailingCohortPattern = new RegExp(`\\s+(?:${cohortWord})(?:\\s+(?:located\\s+)?(?:in|near|around|from))?\\s*$`, "i")

const softwareOfferPattern = /\b(software|saas|platform|application|app)\b/i
const serviceOfferPattern = /\b(services?|consulting|agency|maintenance|installation|training)\b/i
const physicalOfferPattern = /\b(equipment|machinery|machines?|panels?|supplies|chemicals?|products?|parts?|components?|materials?|tools?|devices?|goods?)\b/i

const locations: Array<{ pattern: RegExp; location: NonNullable<SearchIntentV2["location"]> }> = [
  { pattern: /\bchicago\b/i, location: { city: "Chicago", region: "Illinois", country: "US" } },
  { pattern: /\barkansas\b/i, location: { region: "Arkansas", country: "US" } },
  { pattern: /\bdallas\b/i, location: { city: "Dallas", region: "Texas", country: "US" } },
  { pattern: /\bhouston\b/i, location: { city: "Houston", region: "Texas", country: "US" } },
  { pattern: /\bmiami\b/i, location: { city: "Miami", region: "Florida", country: "US" } },
  { pattern: /\blos angeles\b|\bla\b/i, location: { city: "Los Angeles", region: "California", country: "US" } },
  { pattern: /\bnew york\b/i, location: { city: "New York", region: "New York", country: "US" } },
  { pattern: /\b(united states|usa)\b/i, location: { country: "US" } },
  { pattern: /\bcanada\b/i, location: { country: "CA" } },
]

export function retrieveBuyerCohortCandidates(
  query: string | NormalizedLeadQuery,
  offerProfile?: Partial<OfferProfileV2>,
): BuyerCohortTaxonomyEntry[] {
  const normalized = typeof query === "string" ? normalizeLeadQuery(query) : query
  const normalizedOfferProfile = normalizeOfferProfile(offerProfile)
  const sourceOffer = normalizedOfferProfile?.canonicalOffer || normalized.productPhrase

  return buyerCohortTaxonomy
    .map((candidate) => ({
      candidate,
      exactScore: exactMatchScore(candidate, sourceOffer),
      kindScore: normalizedOfferProfile?.kind && candidate.offerKinds.includes(normalizedOfferProfile.kind) ? 1 : 0,
    }))
    .filter((item) => item.exactScore > 0)
    .sort((left, right) =>
      right.exactScore - left.exactScore
      || right.kindScore - left.kindScore
      || left.candidate.canonicalOffer.localeCompare(right.candidate.canonicalOffer),
    )
    .slice(0, 20)
    .map(({ candidate }) => candidate)
}

export function buildBuyerCohortPlan(input: {
  rawQuery: string
  offerProfile?: Partial<OfferProfileV2>
}): SearchIntentV2 {
  const normalized = normalizeLeadQuery(input.rawQuery)
  const offerProfileInput = normalizeOfferProfile(input.offerProfile)

  if ((input.offerProfile?.canonicalOffer !== undefined && !offerProfileInput?.canonicalOffer)
    || (!normalized.productPhrase && !offerProfileInput?.canonicalOffer)) {
    throw new BuyerCohortPlanningError()
  }

  const selected = retrieveBuyerCohortCandidates(normalized, offerProfileInput)[0] ?? genericCandidate(normalized, offerProfileInput)
  const offerProfile = mergeOfferProfile(selected, normalized, offerProfileInput)

  if (!offerProfile.canonicalOffer) throw new BuyerCohortPlanningError()

  return searchIntentV2Schema.parse({
    version: "v2",
    rawQuery: normalized.rawQuery,
    offerProfile,
    buyerCohort: cohortFor(selected),
    ...(normalized.location ? { location: normalized.location } : {}),
    variants: buildExactlySevenVariants(selected, offerProfile.canonicalOffer),
  })
}

function normalizeLeadQuery(rawQuery: string): NormalizedLeadQuery {
  const rawQueryTrimmed = rawQuery.trim().replace(/\s+/g, " ")
  const match = locations.find(({ pattern }) => pattern.test(rawQueryTrimmed))
  const location = match?.location

  return {
    rawQuery: rawQueryTrimmed,
    productPhrase: normalizeOfferText(rawQueryTrimmed, match?.pattern),
    ...(location ? { location } : {}),
  }
}

function normalizeOfferProfile(offerProfile?: Partial<OfferProfileV2>): Partial<OfferProfileV2> | undefined {
  if (!offerProfile) return undefined
  return {
    ...offerProfile,
    ...(offerProfile.canonicalOffer !== undefined ? { canonicalOffer: normalizeOfferText(offerProfile.canonicalOffer) } : {}),
  }
}

function normalizeOfferText(value: string, locationPattern?: RegExp): string {
  const matchedLocation = locationPattern ? undefined : locations.find(({ pattern }) => pattern.test(value))
  return value
    .replace(locationPattern ?? matchedLocation?.pattern ?? /$^/, " ")
    .replace(leadingCohortRequestPattern, " ")
    .replace(trailingCohortPattern, " ")
    .replace(fillerPattern, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

function exactMatchScore(candidate: BuyerCohortTaxonomyEntry, sourceOffer: string): number {
  const source = normalizeText(sourceOffer)
  const canonical = normalizeText(candidate.canonicalOffer)
  if (isStrongTaxonomyPhrase(canonical) && source === canonical) return 2
  return candidate.aliases.some((alias) => {
    const normalizedAlias = normalizeText(alias)
    return isStrongTaxonomyPhrase(normalizedAlias) && source === normalizedAlias
  }) ? 1 : 0
}

function genericCandidate(normalized: NormalizedLeadQuery, offerProfile?: Partial<OfferProfileV2>): BuyerCohortTaxonomyEntry {
  const canonicalOffer = offerProfile?.canonicalOffer?.trim() || normalized.productPhrase
  const kind = offerProfile?.kind ?? inferOfferKind(canonicalOffer)
  const physical = kind === "physical_product"

  return {
    canonicalOffer,
    aliases: [],
    offerKinds: [kind],
    defaultBuyerArchetypes: physical
      ? ["distributor", "importer", "wholesaler", "private_label_brand", "retailer_central_buying", "oem", "bulk_end_buyer", "brand"]
      : ["service_provider", "bulk_end_buyer"],
    excludedArchetypes: ["small_end_buyer", "competitor", "logistics_intermediary"],
    rolePacks: physical ? ["Purchasing / Procurement", "Sourcing", "Operations"] : ["Operations", "Owner / Founder", "IT"],
    providerVocabulary: { tradeTerms: [], businessTerms: [], organizationTerms: [] },
    positiveDemandSignals: physical ? ["supplier search", "inventory demand"] : ["procurement hiring", "expansion"],
    minimumPurchaseCapacity: physical ? "meaningful" : "unknown",
    tradeEvidenceRelevant: physical,
  }
}

function mergeOfferProfile(
  selected: BuyerCohortTaxonomyEntry,
  normalized: NormalizedLeadQuery,
  offerProfile?: Partial<OfferProfileV2>,
): OfferProfileV2 {
  return {
    kind: offerProfile?.kind ?? selected.offerKinds[0] ?? "other",
    canonicalOffer: offerProfile?.canonicalOffer?.trim() || selected.canonicalOffer || normalized.productPhrase,
    constraints: offerProfile?.constraints ?? [],
  }
}

function cohortFor(selected: BuyerCohortTaxonomyEntry) {
  return {
    targetArchetypes: unique(selected.defaultBuyerArchetypes),
    excludedArchetypes: unique(selected.excludedArchetypes).filter((archetype) => !selected.defaultBuyerArchetypes.includes(archetype)),
    targetRoles: unique(selected.rolePacks),
    minimumPurchaseCapacity: selected.minimumPurchaseCapacity,
    positiveDemandSignals: unique(selected.positiveDemandSignals),
    tradeEvidenceRelevant: selected.tradeEvidenceRelevant,
  }
}

function buildExactlySevenVariants(selected: BuyerCohortTaxonomyEntry, canonicalOffer: string) {
  const taxonomyTerms = unique([selected.canonicalOffer, ...selected.aliases]).filter((term) => !hasFillerTerm(term))
  const genericTerms = [canonicalOffer]
  const archetypes = selected.defaultBuyerArchetypes
  const qualifiers = [undefined, "commercial buyer", "central purchasing", "multi-location", "high-volume"]
  const variants: Array<{ key: string; productTerm: string; buyerArchetype: BuyerArchetypeV2; qualifier?: string }> = []
  const seen = new Set<string>()

  if (!normalizeOfferText(canonicalOffer) || archetypes.length === 0) {
    throw new BuyerCohortPlanningError()
  }

  const append = (productTerm: string, buyerArchetype: BuyerArchetypeV2, qualifier?: string) => {
    const normalizedProductTerm = normalizeText(productTerm)
    const normalizedQualifier = qualifier ? normalizeText(qualifier) : ""
    const tuple = [normalizedProductTerm, buyerArchetype, normalizedQualifier].join("|")
    if (!normalizedProductTerm || seen.has(tuple) || variants.length === 7) return
    seen.add(tuple)
    variants.push({ key: `cohort-${variants.length + 1}`, productTerm: normalizedProductTerm, buyerArchetype, ...(normalizedQualifier ? { qualifier: normalizedQualifier } : {}) })
  }

  taxonomyTerms.forEach((term, index) => append(term, archetypes[index % archetypes.length]!))
  const maximumGenericAttempts = archetypes.length * qualifiers.length
  for (let index = 0; variants.length < 7 && index < maximumGenericAttempts; index += 1) {
    append(genericTerms[index % genericTerms.length]!, archetypes[index % archetypes.length]!, qualifiers[Math.floor(index / archetypes.length) % qualifiers.length])
  }

  if (variants.length !== 7) {
    throw new BuyerCohortPlanningError("Unable to build seven buyer-cohort variants")
  }

  return variants
}

function hasFillerTerm(value: string): boolean {
  return value.split(/\s+/).some((term) => fillerTermPattern.test(term))
}

function isStrongTaxonomyPhrase(value: string): boolean {
  return normalizeText(value).split(" ").filter(Boolean).length >= 2
}

function inferOfferKind(canonicalOffer: string): OfferProfileV2["kind"] {
  if (softwareOfferPattern.test(canonicalOffer)) return "software"
  if (serviceOfferPattern.test(canonicalOffer)) return "service"
  if (physicalOfferPattern.test(canonicalOffer)) return "physical_product"
  // Aivoya's buyer searches start from a manufacturer/exporter offer. When a
  // product phrase is not explicitly software or a service, retain the trade
  // discovery path instead of silently excluding ImportYeti for terms such as
  // tires, furniture, apparel, and other unlisted product categories.
  return "physical_product"
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim()
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}
