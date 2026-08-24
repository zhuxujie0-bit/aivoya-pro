import { describe, expect, it } from "vitest"

import { anchoredPaginationWindow } from "./pagination-window"

describe("anchoredPaginationWindow", () => {
  it("keeps the first four pages and final page visible at the start", () => {
    expect(anchoredPaginationWindow(1, 10)).toEqual([1, 2, 3, 4, "ellipsis", 10])
  })

  it("keeps the first, current neighborhood, and final page visible in the middle", () => {
    expect(anchoredPaginationWindow(7, 10)).toEqual([1, "ellipsis", 6, 7, 8, "ellipsis", 10])
  })

  it("keeps the first page and last four pages visible at the end", () => {
    expect(anchoredPaginationWindow(10, 10)).toEqual([1, "ellipsis", 7, 8, 9, 10])
  })
})
