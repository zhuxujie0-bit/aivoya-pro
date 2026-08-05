import { describe, expect, it } from "vitest"

import { buildStrategy, buildTask3SearchInput } from "./data"

describe("customer search strategy intent parsing", () => {
  it("keeps generic Toronto owner searches out of the old US procurement defaults", () => {
    const query = "laundromats in toronto ontario under 10 employees owners only"

    expect(buildStrategy(query)).toMatchObject({
      industry: "laundromats",
      role: "Owner / Founder",
      scale: "under 10 employees",
      region: "Canada · Ontario · Toronto",
      qualifier: "owner-led small business · local buyer search",
    })
  })

  it("passes parsed country, location, and buyer type into the Task 3 search request", () => {
    expect(buildTask3SearchInput("laundromats in toronto ontario under 10 employees owners only")).toMatchObject({
      query: "laundromats in toronto ontario under 10 employees owners only",
      country: "Canada",
      location: "Toronto, Ontario",
      buyerType: "Owner-led laundromats under 10 employees",
      limit: 20,
    })
  })
})
