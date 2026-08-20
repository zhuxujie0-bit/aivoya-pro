import { describe, expect, it } from "vitest"
import { providerSearchPlanSchema, searchIntentV1Schema } from "../../../../../packages/contracts/src/search-intent-v1"

import { compileProviderExecutionPlan, compileProviderSearchPlan, parseSearchIntentV1 } from "./search-intent"

describe("search intent v1", () => {
  it.each(["chicago tires", "tire businesses located in chicago"])("normalizes %s identically", (query) => {
    expect(parseSearchIntentV1(query, 20)).toMatchObject({
      productTerms: ["tires"],
      location: { city: "Chicago", region: "Illinois", country: "US" },
      sourcePolicy: "all_enabled_required",
    })
  })

  it("does not put Chicago into an ImportYeti product description", () => {
    const plan = compileProviderExecutionPlan(parseSearchIntentV1("tire businesses located in chicago", 20))

    expect(plan.requests.find((item) => item.providerId === "importyeti")?.request).toMatchObject({
      product_description: "tires",
    })
  })

  it("does not infer a supplier country without an explicit supplier-country phrase", () => {
    const plan = compileProviderExecutionPlan(parseSearchIntentV1("tires in chicago", 20))

    expect(plan.requests.find((item) => item.providerId === "importyeti")?.request).not.toHaveProperty("supplier_country")
  })

  it("retains an explicitly requested market country without treating it as a product", () => {
    expect(parseSearchIntentV1("laundromats in canada", 20)).toMatchObject({
      productTerms: ["laundromats"],
      location: { country: "CA" },
    })
  })

  it("compiles provider-specific location filters from canonical intent", () => {
    const plan = compileProviderExecutionPlan(parseSearchIntentV1("tire businesses located in chicago", 20))

    expect(plan.requests.find((item) => item.providerId === "outscraper")?.request).toMatchObject({
      query: "tire shop in Chicago, Illinois",
      limit: 20,
    })
    expect(plan.requests.find((item) => item.providerId === "apollo")?.request).toMatchObject({
      organization_keyword: "tires",
      organization_locations: ["Chicago, Illinois, US"],
    })
  })

  it("returns a public plan accepted by the shared strict schema", () => {
    const intent = parseSearchIntentV1("tires in chicago", 20)

    expect(searchIntentV1Schema.parse(intent)).toEqual(intent)
    expect(providerSearchPlanSchema.parse(compileProviderSearchPlan(intent))).toEqual(compileProviderSearchPlan(intent))
  })

  it("keeps an explicit supplier country out of buyer-location filters", () => {
    const plan = compileProviderExecutionPlan(parseSearchIntentV1("tires suppliers in Vietnam", 20))

    expect(plan.requests.find((item) => item.providerId === "importyeti")?.request).toMatchObject({ supplier_country: "VN" })
    expect(plan.requests.find((item) => item.providerId === "outscraper")?.request).toMatchObject({ query: "tire shop" })
    expect(plan.requests.find((item) => item.providerId === "apollo")?.request).not.toHaveProperty("organization_locations")
  })
})
