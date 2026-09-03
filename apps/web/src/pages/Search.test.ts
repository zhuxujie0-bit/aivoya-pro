// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { afterEach, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import React from "react"

import Search, { autoSavedSearchResultIds } from "./Search"
import type { Task3DisplayResult } from "@/components/pages/search/task3-real-data-workflow"

vi.mock("framer-motion", async () => {
  const React = await import("react")
  const Motion = new Proxy({}, { get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
    for (const key of ["initial", "animate", "exit", "transition", "layout"]) delete props[key]
    return React.createElement(String(tag), props, children as React.ReactNode)
  } })
  return { AnimatePresence: ({ children }: { children: React.ReactNode }) => children, motion: Motion }
})
vi.mock("sonner", () => ({ Toaster: () => null, toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/pages/search/SearchProgress", async () => { const React = await import("react"); return { SearchProgress: () => React.createElement("div", null, "恢复中") } })
vi.mock("@/components/pages/search/ResultMap", async () => { const React = await import("react"); return { ResultMap: () => React.createElement("div", null, "结果地图") } })
vi.mock("@/components/pages/search/ResultList", async () => { const React = await import("react"); return { ResultList: ({ results }: { results: Array<{ company: string }> }) => React.createElement("div", null, results.map((item) => item.company).join(",")) } })
vi.mock("@/components/pages/search/CompanyDrawer", () => ({ CompanyDrawer: () => null }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function row(id: string): Task3DisplayResult {
  return { id } as Task3DisplayResult
}

describe("autoSavedSearchResultIds", () => {
  it("marks only search results already materialized as persisted leads", () => {
    const ids = autoSavedSearchResultIds([
      { id: "result-a", lead: { id: "lead-a" } },
      { id: "result-b" },
      { id: "result-c", lead: null },
      { id: "result-d", lead: { id: "lead-d" } },
    ], [row("result-a"), row("result-b"), row("result-c"), row("result-d")])
    expect([...ids]).toEqual(["result-a", "result-d"])
  })
})

describe("search job URL restoration", () => {
  it("reloads persisted results when mounting /search?job=", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      job: { id: "job-refresh-1", query: { query: "HVAC distributors", country: "United States" } },
      results: [{
        id: "result-refresh-1",
        lead: { id: "lead-refresh-1" },
        company: { name: "Restored Buyer Inc", country: "United States" },
        scores: { credibility: 80, maturity: 70, priority: 85, reasons: ["buyer fit"] },
        verification: { phone: "unknown", email: "unknown", reverseEvidence: "unknown" },
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    vi.stubGlobal("fetch", fetch)

    render(React.createElement(MemoryRouter, { initialEntries: ["/search?job=job-refresh-1"] }, React.createElement(Search)))

    expect(await screen.findByText("Restored Buyer Inc")).toBeTruthy()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/v1/search-jobs/job-refresh-1/results", expect.objectContaining({ method: "GET" })))
    expect(screen.getByText("结果地图")).toBeTruthy()
  })
})
