import { describe, expect, it } from "vitest"

import { selectApiRuntime } from "../../../vite.config"

describe("CRM Vite runtime precedence", () => {
  it("routes CRM Lead subresources before the broader search-leads prefix", () => {
    const buyer = { handle: async () => new Response("buyer") }
    const email = { handle: async () => new Response("email") }
    const crm = { handle: async () => new Response("crm") }
    const search = { handle: async () => new Response("search") }

    expect(selectApiRuntime("/api/v1/leads/lead-1/customer-360", {
      buyerIntelligence: buyer,
      email,
      crm,
      searchLeads: search,
    })).toBe(crm)
    expect(selectApiRuntime("/api/v1/leads/lead-1/rescore", {
      buyerIntelligence: buyer,
      email,
      crm,
      searchLeads: search,
    })).toBe(crm)
    expect(selectApiRuntime("/api/v1/leads", {
      buyerIntelligence: buyer,
      email,
      crm,
      searchLeads: search,
    })).toBe(search)
  })
})
