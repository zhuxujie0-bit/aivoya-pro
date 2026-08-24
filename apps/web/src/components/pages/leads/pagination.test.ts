import { describe, expect, it } from "vitest"

import { LEADS_PAGE_SIZE_OPTIONS, paginateItems, paginationWindow, parseLeadPageSize } from "./pagination"

describe("leads pagination", () => {
  it("supports 20 and 30 leads per page", () => {
    expect(LEADS_PAGE_SIZE_OPTIONS).toEqual([20, 30])
    expect(parseLeadPageSize("30")).toBe(30)
    expect(parseLeadPageSize("20")).toBe(20)
    expect(parseLeadPageSize("100")).toBe(20)
  })

  it("slices items and clamps the current page", () => {
    const items = Array.from({ length: 55 }, (_, index) => index + 1)

    expect(paginateItems(items, 1, 20)).toMatchObject({
      currentPage: 1,
      totalPages: 3,
      startItem: 1,
      endItem: 20,
      items: items.slice(0, 20),
    })
    expect(paginateItems(items, 3, 20)).toMatchObject({
      currentPage: 3,
      startItem: 41,
      endItem: 55,
      items: items.slice(40, 55),
    })
    expect(paginateItems(items, 99, 30)).toMatchObject({
      currentPage: 2,
      totalPages: 2,
      startItem: 31,
      endItem: 55,
      items: items.slice(30, 55),
    })
  })

  it("returns first/current/last anchored page controls", () => {
    expect(paginationWindow(1, 10)).toEqual([1, 2, 3, 4, "ellipsis", 10])
    expect(paginationWindow(5, 10)).toEqual([1, "ellipsis", 4, 5, 6, "ellipsis", 10])
    expect(paginationWindow(10, 10)).toEqual([1, "ellipsis", 7, 8, 9, 10])
  })
})
