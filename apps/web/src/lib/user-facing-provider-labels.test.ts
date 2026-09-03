import { describe, expect, it } from "vitest"

import { publicProviderLabel, publicProviderLabels, redactProviderNames } from "./user-facing-provider-labels"

describe("user-facing provider labels", () => {
  it("redacts concrete provider names into capability labels", () => {
    expect(publicProviderLabel("importyeti")).toBe("买家信号")
    expect(publicProviderLabel("outscraper")).toBe("企业资料核验")
    expect(publicProviderLabel("apollo")).toBe("联系人补全")
    expect(publicProviderLabel("zerobounce")).toBe("邮箱验证")
    expect(publicProviderLabel("openai")).toBe("AI 解读")
    expect(publicProviderLabel("google")).toBe("公开网页核验")
  })

  it("deduplicates public labels", () => {
    expect(publicProviderLabels(["apollo", "Apollo", "openai"])).toEqual(["联系人补全", "AI 解读"])
  })

  it("redacts provider names embedded in user-facing evidence", () => {
    expect(
      redactProviderNames("ImportYeti, Outscraper, Apollo, Hunter, Serper, Clearbit, RocketReach, Snov.io"),
    ).toBe("买家信号, 企业资料核验, 联系人补全, 邮箱数据, 公开网页检索, 企业数据, 联系人数据, 邮箱数据")
  })
})
