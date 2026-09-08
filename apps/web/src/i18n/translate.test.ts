import { describe, expect, it } from "vitest"

import { formatNumber, formatPercent, resolveMessage, translate } from "@/i18n/translate"
import { isLocale, originalText } from "@/i18n/types"

describe("translation runtime", () => {
  it("interpolates variables and falls back to Chinese", () => {
    expect(translate("en", "core.reviewCount", { count: 3 })).toBe("3 items awaiting review")
    expect(resolveMessage("en", "中文回退", undefined)).toBe("中文回退")
  })

  it("formats the same value for the active locale", () => {
    expect(formatNumber("en", 1234)).toBe("1,234")
    expect(formatNumber("zh", 1234)).toBe("1,234")
    expect(formatPercent("en", 0.236)).toContain("23.6")
  })

  it("validates supported locales and preserves original text", () => {
    expect(isLocale("zh")).toBe(true)
    expect(isLocale("en")).toBe(true)
    expect(isLocale("fr")).toBe(false)
    expect(originalText("原始数据")).toBe("原始数据")
  })
})
