import { describe, expect, it } from "vitest"

import {
  IMPORTYETI_ENV_NAMES,
  buildApolloContactEnrichmentPayload,
  buildGoogleVerificationQueryPackage,
  buildImportYetiCompanyProfilePayload,
  buildImportYetiSearchPayload,
  createApolloAdapter,
  createImportYetiAdapter,
  estimateImportYetiUsage,
  normalizeProviderError,
  resolveProviderStatus,
} from "./providers"

describe("buyer intelligence provider skeletons", () => {
  it("builds ImportYeti payloads without making browser-live calls", () => {
    expect(IMPORTYETI_ENV_NAMES.IMPORTYETI_API_KEY).toBe("IMPORTYETI_API_KEY")

    const payload = buildImportYetiSearchPayload({
      productName: " industrial bearing ",
      productKeywords: ["bearing", "bearing"],
      hsCodes: ["848210"],
      buyerCountries: ["us"],
      supplierCountries: ["cn"],
      limit: 250,
    })

    expect(payload.noLiveRequest).toBe(true)
    expect(payload.pagination.limit).toBe(100)
    expect(payload.query.keywords).toEqual(["bearing"])

    expect(buildImportYetiCompanyProfilePayload({
      externalCompanyId: " iy_1 ",
      domain: "https://www.example.com/path",
    }).domain).toBe("example.com")
  })

  it("estimates fractional ImportYeti usage", () => {
    const estimate = estimateImportYetiUsage({
      maxResults: 5,
      includeProfiles: true,
    }, {
      searchCreditCost: 0.2,
      profileCreditCost: 1,
      shipmentCreditCost: 1,
    })

    expect(estimate.estimatedCredits).toBe(5.2)
  })

  it("keeps live providers disabled in browser code and redacts secrets", () => {
    const status = resolveProviderStatus({
      provider: "importyeti",
      configuredProvider: "importyeti",
      liveProvider: "importyeti",
      runtime: "browser",
      requiredConfig: { IMPORTYETI_API_KEY: "live_key_value_123" },
      requiredConfigKeys: ["IMPORTYETI_API_KEY"],
    })

    expect(status.state).toBe("disabled")
    expect(JSON.stringify(status)).not.toContain("live_key_value_123")
    expect(createImportYetiAdapter({
      runtime: "browser",
      tradeDataProvider: "importyeti",
      hasApiKey: true,
    }).capabilities.canFetchLive).toBe(false)
  })

  it("builds Apollo and Google manual packages", () => {
    const apollo = buildApolloContactEnrichmentPayload({
      company: { name: "Bearing Depot", domain: "bearingdepot.example", country: "us" },
      buyerProfile: { productCategories: ["bearings"] },
      searchCriteria: {
        titles: ["Purchasing Manager", "Purchasing Manager"],
        seniorities: ["Manager"],
        maxContacts: 20,
      },
    })

    expect(apollo.mode).toBe("manual")
    expect(apollo.company.country).toBe("US")
    expect(apollo.contactFilters.titles).toEqual(["Purchasing Manager"])
    expect(createApolloAdapter({ runtime: "browser", contactEnrichmentProvider: "apollo", hasApiKey: true }).capabilities.canEnrichLive).toBe(false)

    const google = buildGoogleVerificationQueryPackage({
      companyName: "Bearing Depot",
      domain: "bearingdepot.example",
      productKeywords: ["industrial bearing"],
      hsCodes: ["848210"],
    })

    expect(google.noLiveSearch).toBe(true)
    expect(google.groups.procurement[0]?.query).toContain("procurement")
    expect(google.groups.contact_discovery[0]?.query).toContain("bearingdepot.example")
  })

  it("normalizes provider errors to the Task 3 taxonomy", () => {
    expect(normalizeProviderError({
      provider: "apollo",
      operation: "contact_enrichment",
      error: { status: 401, message: "Authorization: Bearer live_secret" },
    })).toMatchObject({
      category: "authentication_failed",
      retryable: false,
      safeMessage: "Authorization: Bearer [redacted]",
    })

    expect(normalizeProviderError({
      provider: "importyeti",
      operation: "search_buyers",
      error: { status: 503, message: "Provider unavailable" },
    }).retryable).toBe(true)
  })
})
