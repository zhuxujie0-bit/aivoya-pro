import { describe, expect, it } from "vitest"

import {
  SEARCH_RESULT_PAGE_SIZE,
  paginateSearchResults,
  searchResultPageWindow,
  unsavedSearchResultIds,
} from "./result-list-pagination"

describe("search result list pagination", () => {
  it("caps customer-search result pages at 10 rows", () => {
    const items = Array.from({ length: 23 }, (_, index) => ({ id: `lead-${index + 1}` }))

    expect(SEARCH_RESULT_PAGE_SIZE).toBe(10)
    expect(paginateSearchResults(items, 1)).toMatchObject({
      currentPage: 1,
      totalPages: 3,
      startItem: 1,
      endItem: 10,
      items: items.slice(0, 10),
    })
    expect(paginateSearchResults(items, 3)).toMatchObject({
      currentPage: 3,
      startItem: 21,
      endItem: 23,
      items: items.slice(20, 23),
    })
  })

  it("returns first/current/last anchored page controls", () => {
    expect(searchResultPageWindow(1, 8)).toEqual([1, 2, 3, 4, "ellipsis", 8])
    expect(searchResultPageWindow(5, 8)).toEqual([1, "ellipsis", 4, 5, 6, "ellipsis", 8])
    expect(searchResultPageWindow(8, 8)).toEqual([1, "ellipsis", 5, 6, 7, 8])
  })

  it("selects only not-yet-saved filtered leads for add-all", () => {
    expect(unsavedSearchResultIds(
      [{ id: "a" }, { id: "b" }, { id: "c" }],
      new Set(["b"]),
      { c: true },
    )).toEqual(["a"])
  })
})
