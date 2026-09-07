import { describe, expect, it, vi } from "vitest"

import { createImportYetiVerificationProvider } from "./importyeti-verification-provider"

describe("ImportYeti reverse-evidence verification", () => {
  it("confirms a shortened ImportYeti brand via detail aliases/domain and real shipments", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/company/search")) {
        return new Response(JSON.stringify({ data: [{ title: "James Avery", key: "company/james-avery" }] }), { status: 200 })
      }
      return new Response(JSON.stringify({
        data: {
          title: "James Avery",
          also_known_names: ["James Avery Artisan Jewelry"],
          website: "https://www.jamesavery.com",
          total_shipments: 66,
        },
      }), { status: 200, headers: { "x-request-id": "iy-james-avery" } })
    })
    const provider = createImportYetiVerificationProvider({ apiKey: "secret", baseUrl: "https://iy.test", fetch })
    const result = await provider.verify({
      lead: { id: "lead-james", companyId: "company-james" },
      company: { name: "James Avery Artisan Jewelry", domain: "jamesavery.com" },
      now: "2026-09-02T00:00:00.000Z",
    })

    expect(result).toMatchObject({ status: "verified", matchedSlug: "james-avery" })
    expect(result.evidence?.claim).toContain("66 shipments")
    expect(fetch).toHaveBeenCalledTimes(3) // search + identity detail + final trade detail
  })

  it("keeps unrelated loose candidates unknown", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: [{ title: "Ashland Chemicals", key: "company/ashland-chemicals" }] }), { status: 200 }))
    const provider = createImportYetiVerificationProvider({ apiKey: "secret", baseUrl: "https://iy.test", fetch })
    const result = await provider.verify({
      lead: { id: "lead-ashland", companyId: "company-ashland" },
      company: { name: "Ashland Tire & Auto" },
      now: "2026-09-02T00:00:00.000Z",
    })
    expect(result.status).toBe("unknown")
    expect(fetch).toHaveBeenCalledOnce()
  })
})
