import { describe, expect, it } from "vitest"

import { buildStrategy, buildTask3SearchInput, foregroundSearchResultLimit } from "./data"

describe("customer search strategy intent parsing", () => {
  it("keeps the synchronous lead-search batch small enough to return promptly", () => {
    expect(foregroundSearchResultLimit()).toBe(20)
  })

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
      // discovery 阶段只拉公司、不做逐家富化，走 Apollo 分页，所以上限是 FOREGROUND_SEARCH_TARGET。
      limit: 1000,
    })
  })

  it("keeps the legacy Decision maker buyer type for generic Task 3 searches", () => {
    expect(buildTask3SearchInput("tires in chicago")).toMatchObject({
      buyerType: "Decision maker tires",
    })
  })

  it("removes location filler words without losing the selected location", () => {
    expect(buildStrategy("hvac companies located in chicago")).toMatchObject({
      industry: "hvac companies",
      region: "United States · Illinois · Chicago",
    })
  })

  it("keeps the legacy operations buyer type for Task 3 searches", () => {
    expect(buildTask3SearchInput("tires operations managers in chicago")).toMatchObject({
      buyerType: "Operations Manager tires operations managers",
    })
  })

  it("keeps Mexico spelled out in the legacy Task 3 request", () => {
    expect(buildTask3SearchInput("tire distributors in mexico")).toMatchObject({
      country: "Mexico",
    })
  })

  it("keeps Dubai in the legacy Task 3 request", () => {
    expect(buildTask3SearchInput("tire distributors in dubai")).toMatchObject({
      country: "United Arab Emirates",
    })
  })
})
