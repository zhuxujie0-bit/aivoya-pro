import { describe, expect, it } from "vitest"

import {
  LEADS_PAGE_SIZE_OPTIONS,
  buildLeadPageQuery,
  normalizeLeadPageMeta,
  paginationItems,
  parseLeadPageSize,
  serializeLeadPageQuery,
} from "./pagination"

describe("leads pagination", () => {
  it("supports the server page sizes", () => {
    expect(LEADS_PAGE_SIZE_OPTIONS).toEqual([20, 50, 100])
    expect(parseLeadPageSize("100")).toBe(100)
    expect(parseLeadPageSize("50")).toBe(50)
    expect(parseLeadPageSize("20")).toBe(20)
    expect(parseLeadPageSize("30")).toBe(20)
  })

  it("builds a deterministic server query from page state", () => {
    const query = buildLeadPageQuery({
      page: 2,
      pageSize: 50,
      search: "  Nordwind  ",
      tab: "pool",
      view: "mine",
      relation: "searched",
      countries: new Set(["Germany", "China"]),
      stages: new Set(["已验证"]),
      sources: new Set(["搜索", "海外线索"]),
      verifReq: new Set([2, 0]),
      scoreBand: "high",
      sort: "company",
      dir: "asc",
    })

    expect(query).toEqual({
      page: 2,
      pageSize: 50,
      q: "Nordwind",
      tab: "pool",
      view: "mine",
      relation: "searched",
      country: ["China", "Germany"],
      stage: ["已验证"],
      source: ["搜索", "海外线索"],
      verify: ["phone", "customs"],
      scoreBand: "high",
      sort: "company",
      dir: "asc",
    })
    expect(serializeLeadPageQuery(query)).toBe(
      "page=2&pageSize=50&q=Nordwind&tab=pool&view=mine&relation=searched&country=China&country=Germany&stage=%E5%B7%B2%E9%AA%8C%E8%AF%81&source=%E6%90%9C%E7%B4%A2&source=%E6%B5%B7%E5%A4%96%E7%BA%BF%E7%B4%A2&verify=phone&verify=customs&scoreBand=high&sort=company&dir=asc",
    )
  })

  it("round-trips the customer group filter", () => {
    const query = buildLeadPageQuery({
      page: 1,
      pageSize: 20,
      search: "",
      tab: "pool",
      view: "mine",
      group: "  group_42  ",
      countries: new Set(),
      stages: new Set(),
      sources: new Set(),
      verifReq: new Set(),
      scoreBand: "all",
      sort: "priority",
      dir: "desc",
    })
    expect(query.group).toBe("group_42")
    expect(serializeLeadPageQuery(query)).toContain("group=group_42")

    // A blank group must not leak an empty param onto the request.
    const noGroup = buildLeadPageQuery({
      page: 1,
      pageSize: 20,
      search: "",
      tab: "pool",
      view: "mine",
      group: "   ",
      countries: new Set(),
      stages: new Set(),
      sources: new Set(),
      verifReq: new Set(),
      scoreBand: "all",
      sort: "priority",
      dir: "desc",
    })
    expect(noGroup.group).toBeUndefined()
    expect(serializeLeadPageQuery(noGroup)).not.toContain("group=")
  })

  it("normalizes server metadata without rendering a bogus empty page", () => {
    expect(normalizeLeadPageMeta({ page: 99, pageSize: 20, total: 41, totalPages: 3, startItem: 41, endItem: 41 }, 20)).toEqual({
      page: 3,
      pageSize: 20,
      total: 41,
      totalPages: 3,
      startItem: 41,
      endItem: 41,
    })
    expect(normalizeLeadPageMeta({ total: 0 }, 50)).toEqual({
      page: 1,
      pageSize: 50,
      total: 0,
      totalPages: 1,
      startItem: 0,
      endItem: 0,
    })
  })

  it("returns anchored page controls", () => {
    expect(paginationItems(1, 10)).toEqual([1, 2, 3, 4, "ellipsis", 10])
    expect(paginationItems(5, 10)).toEqual([1, "ellipsis", 4, 5, 6, "ellipsis", 10])
    expect(paginationItems(10, 10)).toEqual([1, "ellipsis", 7, 8, 9, 10])
  })
})
