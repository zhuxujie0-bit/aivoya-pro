import { describe, expect, it } from "vitest"

import { buildProgressCounterCopy } from "./search-progress-copy"

describe("SearchProgress counter copy", () => {
  it("does not show simulated found or deduped counts during live searches", () => {
    expect(buildProgressCounterCopy({
      liveMode: true,
      found: 218,
      deduped: 37,
      remainSeconds: 0,
    })).toEqual({
      primary: "正在处理真实搜索",
      secondary: "结果返回后显示数量",
    })
  })

  it("keeps simulated counters only for the demo animation path", () => {
    expect(buildProgressCounterCopy({
      liveMode: false,
      found: 218,
      deduped: 37,
      remainSeconds: 0,
    })).toEqual({
      primary: "已发现 218 · 已去重 37",
      secondary: "预计剩余 00:00",
    })
  })
})
