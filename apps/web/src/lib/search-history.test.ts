import { describe, expect, it } from "vitest"
import {
  SEARCH_HISTORY_STORAGE_KEY,
  clearSearchHistory,
  formatRelativeTime,
  getSearchHistory,
  recordSearch,
} from "./search-history"

/** Minimal in-memory Storage stand-in so the pure logic is testable without a browser. */
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  }
}

describe("search-history", () => {
  it("returns an empty list when nothing is stored", () => {
    expect(getSearchHistory(fakeStorage())).toEqual([])
  })

  it("returns an empty list (not a throw) when the stored value is corrupt", () => {
    const storage = fakeStorage({ [SEARCH_HISTORY_STORAGE_KEY]: "not json" })
    expect(getSearchHistory(storage)).toEqual([])
  })

  it("records a search newest-first", () => {
    const storage = fakeStorage()
    recordSearch({ query: "德国座椅系统", count: 12, at: "2026-09-01T00:00:00.000Z" }, storage)
    const after = recordSearch({ query: "巴西汽车零件", count: 5, at: "2026-09-02T00:00:00.000Z" }, storage)
    expect(after.map((e) => e.query)).toEqual(["巴西汽车零件", "德国座椅系统"])
  })

  it("keeps the saved job id needed to restore results without rerunning the search", () => {
    const storage = fakeStorage()
    const after = recordSearch({
      query: "德国座椅系统",
      count: 12,
      jobId: "search-job-123",
      at: "2026-09-01T00:00:00.000Z",
    }, storage)

    expect(after[0]).toEqual({
      query: "德国座椅系统",
      count: 12,
      jobId: "search-job-123",
      at: "2026-09-01T00:00:00.000Z",
    })
  })

  it("dedupes the same query case-insensitively and moves it to the top", () => {
    const storage = fakeStorage()
    recordSearch({ query: "German seats", count: 3, at: "2026-09-01T00:00:00.000Z" }, storage)
    recordSearch({ query: "Brazil parts", count: 8, at: "2026-09-02T00:00:00.000Z" }, storage)
    const after = recordSearch({ query: "german SEATS", count: 9, at: "2026-09-03T00:00:00.000Z" }, storage)
    expect(after).toHaveLength(2)
    expect(after[0]).toMatchObject({ query: "german SEATS", count: 9 })
  })

  it("ignores blank queries", () => {
    const storage = fakeStorage()
    expect(recordSearch({ query: "   ", count: 4 }, storage)).toEqual([])
  })

  it("caps the list at 30 entries", () => {
    const storage = fakeStorage()
    for (let i = 0; i < 35; i += 1) {
      recordSearch({ query: `query-${i}`, count: i, at: `2026-09-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z` }, storage)
    }
    expect(getSearchHistory(storage)).toHaveLength(30)
  })

  it("clears stored history", () => {
    const storage = fakeStorage()
    recordSearch({ query: "keep me?", count: 1 }, storage)
    expect(clearSearchHistory(storage)).toEqual([])
    expect(getSearchHistory(storage)).toEqual([])
  })

  it("formats relative time in Chinese", () => {
    const now = new Date("2026-09-03T12:00:00.000Z")
    expect(formatRelativeTime("2026-09-03T11:59:30.000Z", now)).toBe("刚刚")
    expect(formatRelativeTime("2026-09-03T11:30:00.000Z", now)).toBe("30 分钟前")
    expect(formatRelativeTime("2026-09-03T09:00:00.000Z", now)).toBe("3 小时前")
    expect(formatRelativeTime("2026-08-31T12:00:00.000Z", now)).toBe("3 天前")
  })
})
