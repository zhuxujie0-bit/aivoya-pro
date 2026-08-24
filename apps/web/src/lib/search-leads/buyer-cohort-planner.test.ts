import { expect, it } from "vitest"

import { BuyerCohortPlanningError, buildBuyerCohortPlan, retrieveBuyerCohortCandidates } from "./buyer-cohort-planner.js"

it("removes location wording but retains a buyer cohort and seven related variants", () => {
  const plan = buildBuyerCohortPlan({
    rawQuery: "cleaning suppliers located in Arkansas",
    offerProfile: { kind: "physical_product", canonicalOffer: "cleaning supplies", constraints: [] },
  })

  expect(plan.location).toEqual({ country: "US", region: "Arkansas" })
  expect(plan.variants).toHaveLength(7)
  expect(plan.variants.map((item) => item.productTerm)).not.toContain("located")
  expect(plan.buyerCohort.targetArchetypes).toEqual(expect.arrayContaining(["distributor", "importer", "wholesaler"]))
  expect(plan.buyerCohort.excludedArchetypes).toContain("small_end_buyer")
})

it("does not classify every local company as a bulk buyer", () => {
  const plan = buildBuyerCohortPlan({ rawQuery: "bookkeeping software for Chicago businesses" })

  expect(plan.buyerCohort.targetArchetypes).not.toContain("importer")
})

it("retrieves the canonical cleaning offer before lower-overlap candidates", () => {
  const candidates = retrieveBuyerCohortCandidates("industrial cleaning supplies distributors", {
    kind: "physical_product",
    canonicalOffer: "cleaning supplies",
    constraints: [],
  })

  expect(candidates).not.toHaveLength(0)
  expect(candidates[0]?.canonicalOffer).toBe("cleaning supplies")
})

it("keeps valid exact multi-token taxonomy aliases available for planning", () => {
  const plan = buildBuyerCohortPlan({ rawQuery: "accounting software buyers in Chicago" })

  expect(plan.offerProfile).toMatchObject({ kind: "software", canonicalOffer: "bookkeeping software" })
  expect(plan.variants.map(({ productTerm }) => productTerm)).toContain("accounting software")
  expect(plan.buyerCohort.tradeEvidenceRelevant).toBe(false)
})

it("does not replace industrial automation software with a one-token bookkeeping match", () => {
  const plan = buildBuyerCohortPlan({ rawQuery: "industrial automation software buyers in Chicago" })

  expect(plan.offerProfile).toMatchObject({
    kind: "software",
    canonicalOffer: "industrial automation software",
  })
  expect(plan.variants).toHaveLength(7)
  expect(new Set(plan.variants.map(({ productTerm }) => productTerm))).toEqual(
    new Set(["industrial automation software"]),
  )
  expect(plan.variants.map(({ productTerm }) => productTerm).join(" ")).not.toMatch(/bookkeeping|accounting/)
  expect(plan.buyerCohort.targetArchetypes).not.toContain("small_end_buyer")
  expect(plan.buyerCohort.tradeEvidenceRelevant).toBe(false)
})

it("does not replace cleaning equipment with cleaning supplies or industrial equipment", () => {
  const plan = buildBuyerCohortPlan({ rawQuery: "cleaning equipment buyers in Chicago" })

  expect(retrieveBuyerCohortCandidates("cleaning equipment buyers in Chicago")).toEqual([])
  expect(plan.offerProfile).toMatchObject({
    kind: "physical_product",
    canonicalOffer: "cleaning equipment",
  })
  expect(new Set(plan.variants.map(({ productTerm }) => productTerm))).toEqual(new Set(["cleaning equipment"]))
  expect(plan.variants.map(({ productTerm }) => productTerm)).not.toContain("cleaning supplies")
})

it("preserves solar panels as a trade-relevant commercial physical-product cohort", () => {
  const plan = buildBuyerCohortPlan({ rawQuery: "solar panels buyers in Chicago" })

  expect(plan.offerProfile).toMatchObject({ kind: "physical_product", canonicalOffer: "solar panels" })
  expect(new Set(plan.variants.map(({ productTerm }) => productTerm))).toEqual(new Set(["solar panels"]))
  expect(plan.buyerCohort.targetArchetypes).toEqual(
    expect.arrayContaining(["distributor", "importer", "wholesaler", "bulk_end_buyer"]),
  )
  expect(plan.buyerCohort.targetArchetypes).not.toContain("small_end_buyer")
  expect(plan.buyerCohort.excludedArchetypes).toContain("small_end_buyer")
  expect(plan.buyerCohort.tradeEvidenceRelevant).toBe(true)
})

it("treats an otherwise-unknown product buyer search as trade-eligible", () => {
  const plan = buildBuyerCohortPlan({ rawQuery: "tire distributors in Chicago" })

  expect(plan.offerProfile).toMatchObject({ kind: "physical_product", canonicalOffer: "tire" })
  expect(plan.buyerCohort.tradeEvidenceRelevant).toBe(true)
  expect(plan.buyerCohort.targetArchetypes).toEqual(expect.arrayContaining(["distributor", "importer", "wholesaler"]))
})

it("normalizes and prioritizes an explicit canonical offer over the raw query", () => {
  const plan = buildBuyerCohortPlan({
    rawQuery: "bookkeeping software buyers in Chicago",
    offerProfile: { kind: "software", canonicalOffer: "  Industrial AUTOMATION software buyers  ", constraints: [] },
  })

  expect(plan.offerProfile.canonicalOffer).toBe("industrial automation software")
  expect(new Set(plan.variants.map(({ productTerm }) => productTerm))).toEqual(
    new Set(["industrial automation software"]),
  )
})

it.each([
  ["distributor management software buyers in Chicago", "distributor management software"],
  ["buyer intent software buyers in Chicago", "buyer intent software"],
  ["importer compliance software buyers in Chicago", "importer compliance software"],
  ["find distributors of industrial automation software in Chicago", "industrial automation software"],
  ["buyers of solar panels", "solar panels"],
  ["importers for cleaning equipment", "cleaning equipment"],
  ["wholesalers of industrial equipment", "industrial equipment"],
])("removes only contextual buyer-cohort wording from %s", (rawQuery, canonicalOffer) => {
  const plan = buildBuyerCohortPlan({ rawQuery })

  expect(plan.offerProfile.canonicalOffer).toBe(canonicalOffer)
  expect(plan.variants.map(({ productTerm }) => productTerm)).toContain(canonicalOffer)
})

it("creates seven distinct product, cohort, and qualifier variants without query filler", () => {
  const plan = buildBuyerCohortPlan({
    rawQuery: "find industrial cleaning supplies located in Arkansas",
    offerProfile: { kind: "physical_product", canonicalOffer: "cleaning supplies", constraints: [] },
  })
  const tuples = plan.variants.map(({ productTerm, buyerArchetype, qualifier }) =>
    [productTerm, buyerArchetype, qualifier ?? ""].join("|").toLowerCase(),
  )

  expect(new Set(tuples).size).toBe(7)
  expect(plan.variants.flatMap((variant) => [variant.productTerm, variant.qualifier ?? ""])).not.toEqual(
    expect.arrayContaining(["find", "located", "arkansas"]),
  )
})

it.each([
  { rawQuery: "   ", offerProfile: undefined },
  { rawQuery: "find", offerProfile: undefined },
  {
    rawQuery: "cleaning supplies in Arkansas",
    offerProfile: { kind: "physical_product" as const, canonicalOffer: "find located in", constraints: [] },
  },
])("rejects planner input without a meaningful offer: $rawQuery", ({ rawQuery, offerProfile }) => {
  const buildPlan = () => buildBuyerCohortPlan({ rawQuery, offerProfile })

  expect(buildPlan).toThrow(BuyerCohortPlanningError)
  expect(buildPlan).toThrow("A meaningful offer is required")
})
