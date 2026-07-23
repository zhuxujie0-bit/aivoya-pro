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
      redactProviderNames("ImportYeti found the buyer, Outscraper verified the website, Apollo found contacts, ZeroBounce checked email, and OpenAI wrote the summary."),
    ).toBe("买家信号 found the buyer, 企业资料核验 verified the website, 联系人补全 found contacts, 邮箱验证 checked email, and AI 解读 wrote the summary.")
  })
})
