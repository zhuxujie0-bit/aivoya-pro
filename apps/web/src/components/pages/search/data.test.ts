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

  it("keeps multiple countries and Chinese procurement constraints in the strategy preview", () => {
    const query = "帮我找德国和法国的座椅系统制造商，目标是采购负责人，年采购规模 500 万欧元以上"

    expect(buildStrategy(query)).toMatchObject({
      industry: "座椅系统制造商",
      role: "Purchasing / Procurement",
      scale: "年采购规模 ≥ 5,000,000 EUR",
      region: "Germany · France",
    })
  })

  it("submits every parsed country and procurement condition while keeping the primary country field", () => {
    const input = buildTask3SearchInput("帮我找德国和法国的座椅系统制造商，目标是采购负责人，年采购规模 500 万欧元以上")

    expect(input).toMatchObject({
      country: "Germany",
      countries: ["Germany", "France"],
      buyerType: "Purchasing / Procurement",
      icp: {
        industryKeywords: ["座椅系统制造商"],
        countries: ["Germany", "France"],
        // 浏览器只发我们自己的角色枚举；Apollo 的 person_titles 由服务端翻译，
        // 免得同一份供应商词表在浏览器、服务端和界面下拉里各存一份、彼此漂移。
        role: "procurement",
        annualPurchaseMin: { amount: 5_000_000, currency: "EUR" },
      },
    })
  })
})
