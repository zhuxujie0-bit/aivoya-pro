import { describe, expect, it, vi } from "vitest"

import {
  createSearchLeadJob,
  createTask3Lead,
  listTask3Leads,
  normalizeTask3ApiBaseUrl,
  verifyTask3Lead,
} from "./client"

describe("Task 3 search leads client", () => {
  it("normalizes API base URLs", () => {
    expect(normalizeTask3ApiBaseUrl(" https://api.aivoya.test/// ")).toBe("https://api.aivoya.test")
    expect(normalizeTask3ApiBaseUrl("")).toBe("")
    expect(normalizeTask3ApiBaseUrl(undefined)).toBe("")
  })

  it("creates a search job with an idempotency key", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.aivoya.test/api/v1/search-jobs")
      expect(init?.method).toBe("POST")
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("search-1")
      expect(JSON.parse(String(init?.body))).toMatchObject({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
      })
      return jsonResponse({ ok: true, job: { id: "job-1" }, results: [] }, 201)
    })

    const result = await createSearchLeadJob({
      query: "HVAC distributors in Little Rock Arkansas",
      limit: 20,
      idempotencyKey: "search-1",
    }, {
      apiBaseUrl: "https://api.aivoya.test/",
      fetch: fetchSpy,
    })

    expect(result.job).toEqual({ id: "job-1" })
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it("normalizes non-ASCII idempotency keys before sending request headers", async () => {
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const header = new Headers(init?.headers).get("Idempotency-Key")
      expect(header).toMatch(/^task3-search-[a-z0-9]+$/)
      expect(header).not.toContain("帮")
      expect(header).not.toContain("德国")
      return jsonResponse({ ok: true, job: { id: "job-2" }, results: [] }, 201)
    })

    await createSearchLeadJob({
      query: "帮我找德国和波兰的座椅系统制造商",
      limit: 20,
      idempotencyKey: "task3-search-帮我找德国和波兰的座椅系统制造商",
    }, {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchSpy,
    })

    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it("creates, lists, and verifies leads against Task 3 API routes", async () => {
    const calls: string[] = []
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`)
      if (String(input).endsWith("/api/v1/leads") && init?.method === "POST") {
        return jsonResponse({ ok: true, lead: { id: "lead-1" } }, 201)
      }
      if (String(input).endsWith("/api/v1/leads")) {
        return jsonResponse({ ok: true, leads: [{ id: "lead-1" }] }, 200)
      }
      if (String(input).endsWith("/api/v1/leads/lead-1/verify")) {
        return jsonResponse({ ok: true, verification: { id: "verification-1", status: "verified" } }, 200)
      }
      return jsonResponse({ ok: false }, 404)
    })

    await createTask3Lead({
      company: "Little Rock HVAC Supply",
      website: "https://littlerockhvacsupply.example",
      contact: "Morgan Chen",
      email: "morgan.chen@littlerockhvacsupply.example",
      title: "Procurement Manager",
      country: "United States",
      city: "Little Rock",
      state: "Arkansas",
      source: "task3-search",
    }, {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchSpy,
    })
    const leads = await listTask3Leads({ apiBaseUrl: "https://api.aivoya.test", fetch: fetchSpy })
    const verification = await verifyTask3Lead("lead-1", {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchSpy,
      idempotencyKey: "verify-1",
    })

    expect(leads.leads).toEqual([{ id: "lead-1" }])
    expect(verification.verification).toEqual({ id: "verification-1", status: "verified" })
    expect(calls).toEqual([
      "POST https://api.aivoya.test/api/v1/leads",
      "GET https://api.aivoya.test/api/v1/leads",
      "POST https://api.aivoya.test/api/v1/leads/lead-1/verify",
    ])
  })
})

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}
