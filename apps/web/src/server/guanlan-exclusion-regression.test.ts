import { describe, expect, it } from "vitest"

import { createSearchLeadsServerContext, handleSearchLeadsApiRequest } from "./search-leads-api"

async function search(query: string) {
  const context = createSearchLeadsServerContext({
    env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "test-key" },
    fetch: async (input) => {
      if (String(input).includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({ data: [{
          key: "acme-logistics",
          title: "Acme Logistics",
          company_country: "United States",
          company_address: "Houston, Texas, United States",
          product_description: "industrial filters",
          doc_count: 12,
        }] }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
    },
    now: () => "2026-08-17T06:00:00.000Z",
  })
  const response = await handleSearchLeadsApiRequest(new Request("http://localhost/api/v1/search-jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": `regression-${query}` },
    body: JSON.stringify({ query, limit: 20 }),
  }), context)
  const body = await response.json() as { job?: { resultCount: number }; results?: unknown[] }
  return { status: response.status, resultCount: body.job?.resultCount ?? 0, results: body.results ?? [] }
}

describe("Guanlan exclusion handoff regression", () => {
  it("never lets pseudo-exclusion text expand a free-text result set", async () => {
    const control = await search("industrial filter")
    const attemptedExclusion = await search("industrial filter | exclude:exclude-buyer-type:LOGISTICS")

    expect(control).toMatchObject({ status: 201, resultCount: 0, results: [] })
    expect(attemptedExclusion.status).toBe(400)
    expect(attemptedExclusion.resultCount).toBeLessThanOrEqual(control.resultCount)
    expect(attemptedExclusion.results).toEqual([])
  })
})
