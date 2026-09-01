import { describe, expect, it } from "vitest"

import { liveSearchProgressView } from "./search-job-progress"

describe("liveSearchProgressView", () => {
  it("maps actual verification progress into the visible step, counts, and countdown", () => {
    expect(liveSearchProgressView({
      phase: "verifying",
      discovered: 18,
      unique: 11,
      processed: 8,
      target: 20,
      estimatedRemainingSeconds: 42,
      updatedAt: "2026-08-24T09:00:00.000Z",
      providers: [{ providerId: "outscraper", status: "completed", raw: 18, unique: 11 }],
    }, new Date("2026-08-24T09:00:12.000Z"))).toEqual({
      activeStep: 3,
      primary: "已发现 18 · 已去重 11",
      secondary: "预计剩余 ~00:30",
      detail: "正在核验公司资料与联系人 · Outscraper 18",
    })
  })

  it("does not show a fictional countdown after completion", () => {
    expect(liveSearchProgressView({
      phase: "completed",
      discovered: 20,
      unique: 20,
      processed: 20,
      target: 20,
      estimatedRemainingSeconds: 0,
      updatedAt: "2026-08-24T09:00:00.000Z",
      providers: [],
    }, new Date("2026-08-24T09:01:00.000Z"))).toMatchObject({
      activeStep: 4,
      secondary: "搜索完成",
    })
  })

  it("reports the running provider instead of counting a stale estimate down to zero", () => {
    expect(liveSearchProgressView({
      phase: "discovering",
      discovered: 0,
      unique: 0,
      processed: 0,
      target: 20,
      estimatedRemainingSeconds: 18,
      updatedAt: "2026-08-24T09:00:00.000Z",
      providers: [{ providerId: "outscraper", status: "running", raw: 0, unique: 0 }],
    }, new Date("2026-08-24T09:00:30.000Z"))).toEqual({
      activeStep: 2,
      primary: "已发现 0 · 已去重 0",
      secondary: "正在等待 Outscraper 返回",
      detail: "正在并行搜索数据源 · Outscraper 搜索中",
    })
  })

  it("uses a provider-neutral label for customs-data progress", () => {
    const view = liveSearchProgressView({
      phase: "discovering",
      discovered: 8,
      unique: 7,
      processed: 0,
      target: 20,
      estimatedRemainingSeconds: 18,
      updatedAt: "2026-08-24T09:00:00.000Z",
      providers: [{ providerId: "importyeti", status: "running", raw: 8, unique: 7 }],
    }, new Date("2026-08-24T09:00:02.000Z"))

    expect(view.secondary).toBe("预计剩余 ~00:16")
    expect(view.detail).toBe("正在并行搜索数据源 · 海关数据 搜索中")
    expect(JSON.stringify(view)).not.toContain("ImportYeti")
  })
})
