import { describe, expect, it, vi } from "vitest"

import {
  createManualCustomer,
  addSearchResultsToLeadPool,
  createSearchLeadJobRequestIdentity,
  createSearchLeadJob,
  createTask3Lead,
  importTask3LeadsCsv,
  getSearchJobProgress,
  getV2ShadowDiagnostics,
  listTask3Leads,
  normalizeTask3ApiBaseUrl,
  resolveTask3CompanyTradeDetail,
  verifyTask3Lead,
  verifyTask3Leads,
} from "./client"

describe("Task 3 search leads client", () => {
  it("normalizes API base URLs", () => {
    expect(normalizeTask3ApiBaseUrl(" https://api.aivoya.test/// ")).toBe("https://api.aivoya.test")
    expect(normalizeTask3ApiBaseUrl("")).toBe("")
    expect(normalizeTask3ApiBaseUrl(undefined)).toBe("")
  })

  it("resolves trade detail for a company discovered without a provider slug", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.aivoya.test/api/v1/companies/resolve-trade-detail?name=Samsung+Electronics&website=https%3A%2F%2Fsamsung.com&country=US")
      expect(init?.method).toBe("GET")
      return jsonResponse({ ok: true, slug: "samsung-electronics-america" }, 200)
    })

    const result = await resolveTask3CompanyTradeDetail({
      name: "Samsung Electronics",
      website: "https://samsung.com",
      country: "US",
    }, { apiBaseUrl: "https://api.aivoya.test", fetch: fetchSpy })

    expect(result).toMatchObject({ ok: true, slug: "samsung-electronics-america" })
    expect(fetchSpy).toHaveBeenCalledOnce()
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

  it("preserves multi-country ICP fields in the submitted search body", async () => {
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        country: "Germany",
        countries: ["Germany", "France"],
        icp: {
          countries: ["Germany", "France"],
          annualPurchaseMin: { amount: 5_000_000, currency: "EUR" },
        },
      })
      return jsonResponse({ ok: true, job: { id: "job-1" }, results: [] }, 201)
    })

    await createSearchLeadJob({
      query: "seat system manufacturers",
      limit: 20,
      country: "Germany",
      countries: ["Germany", "France"],
      icp: {
        countries: ["Germany", "France"],
        annualPurchaseMin: { amount: 5_000_000, currency: "EUR" },
      },
      idempotencyKey: "search-multi-country-1",
    }, { apiBaseUrl: "https://api.aivoya.test", fetch: fetchSpy })
  })

  it("derives the same predictable job id used for live progress polling", async () => {
    const identity = createSearchLeadJobRequestIdentity({
      query: "Chicago tire shops",
      location: "Chicago, Illinois",
      limit: 20,
    })

    expect(identity).toEqual({
      idempotencyKey: "task3-search-cjfmnf",
      jobId: "search-job-5qw4l4",
    })

    const progress = await getSearchJobProgress(identity.jobId, {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: async (input) => {
        expect(String(input)).toBe(`https://api.aivoya.test/api/v1/search-jobs/${identity.jobId}/progress`)
        return jsonResponse({
          ok: true,
          progress: {
            phase: "discovering",
            discovered: 4,
            unique: 0,
            processed: 0,
            target: 20,
            estimatedRemainingSeconds: 35,
            updatedAt: "2026-08-24T09:00:00.000Z",
            providers: [],
          },
        }, 200)
      },
    })

    expect(progress).toMatchObject({ ok: true, progress: { phase: "discovering", discovered: 4 } })
  })

  it("adds exact saved search results to the Lead Pool without resubmitting their names", async () => {
    const result = await addSearchResultsToLeadPool("search-job-1", ["result-1", "result-2"], {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: async (input, init) => {
        expect(String(input)).toBe("https://api.aivoya.test/api/v1/search-jobs/search-job-1/lead-pool")
        expect(init?.method).toBe("POST")
        expect(JSON.parse(String(init?.body))).toEqual({ resultIds: ["result-1", "result-2"] })
        return jsonResponse({ ok: true, leadIds: ["lead-1", "lead-2"], createdCount: 2, duplicateCount: 0 }, 201)
      },
    })

    expect(result).toEqual({ ok: true, leadIds: ["lead-1", "lead-2"], createdCount: 2, duplicateCount: 0 })
  })

  it("unwraps V2 diagnostics from the API data envelope", async () => {
    const result = await getV2ShadowDiagnostics("search-job-v2", {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: async () => jsonResponse({
        ok: true,
        data: {
          dataMode: "live",
          phase: "partial",
          providerCounts: [],
          tierCounts: {},
          warnings: [],
          summary: { legacyResultCount: 14, v2ResultCount: 25 },
          results: [{ id: "v2-1" }],
        },
      }, 200),
    })

    expect(result).toMatchObject({ ok: true, summary: { v2ResultCount: 25 }, results: [{ id: "v2-1" }] })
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

  it("submits untouched CSV text to the legacy import endpoint", async () => {
    const csv = '\uFEFFcompany,email\r\n"Acme, Inc.",buyer@acme.example\r\n'
    const result = await importTask3LeadsCsv(csv, {
      apiBaseUrl: "https://api.aivoya.test/",
      fetch: async (input, init) => {
        expect(String(input)).toBe("https://api.aivoya.test/api/v1/leads/imports")
        expect(init?.method).toBe("POST")
        expect(new Headers(init?.headers).get("Content-Type")).toBe("text/csv;charset=utf-8")
        expect(init?.body).toBe(csv)
        return jsonResponse({ ok: true, imported: 1, skipped: 0, errors: [] }, 201)
      },
    })

    expect(result).toEqual({ ok: true, imported: 1, skipped: 0, errors: [] })
  })

  it("redacts a supplier name from API errors before UI consumers receive it", async () => {
    const result = await createTask3Lead({ company: "Acme" }, {
      fetch: async () => jsonResponse({
        ok: false,
        error: { providerId: "apollo", category: "missing_config", message: "Apollo API key is required." },
      }, 409),
    })

    expect(result.error?.providerId).toBe("apollo")
    expect(result.error?.message).toBe("联系人补全 API key is required.")
  })

  it("batch-verifies deduped lead IDs through the real three-channel endpoint", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.aivoya.test/api/v1/leads/batch-verify")
      expect(init?.method).toBe("POST")
      expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json")
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("batch-1")
      expect(JSON.parse(String(init?.body))).toEqual({ leadIds: ["lead-1", "lead-2"] })
      return jsonResponse({
        ok: true,
        results: [{ leadId: "lead-1", verification: { email: "verified", phone: "verified", reverseEvidence: "verified" } }],
        summary: { requested: 2, completed: 1, partial: 1, failed: 0 },
      }, 200)
    })

    const result = await verifyTask3Leads(["lead-1", "lead-2", "lead-1"], {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchSpy,
      idempotencyKey: "batch-1",
    })
    expect(result.summary).toEqual({ requested: 2, completed: 1, partial: 1, failed: 0 })
  })

  it("creates a manual customer with only the approved nested request fields", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.aivoya.test/api/v1/leads")
      expect(init?.method).toBe("POST")
      expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json")
      expect(JSON.parse(String(init?.body))).toEqual({
        company: {
          name: "Nordwind Automotive GmbH",
          website: "https://nordwind.example",
          category: "座椅系统制造商",
          country: "德国",
          state: "Bavaria",
          city: "Munich",
          address: "Industriestrasse 9",
          phone: "+49 89 555 0100",
        },
        contact: {
          fullName: "Jan Becker",
          title: "采购经理",
          email: "jan@nordwind.example",
          phone: "+49 89 555 0101",
          linkedinUrl: "https://linkedin.example/in/jan-becker",
        },
      })
      return jsonResponse({ ok: true, lead: { id: "lead-1" }, duplicate: true, tenantId: "must-not-leak" }, 200)
    })

    const result = await createManualCustomer({
      company: {
        name: "Nordwind Automotive GmbH",
        website: "https://nordwind.example",
        category: "座椅系统制造商",
        country: "德国",
        state: "Bavaria",
        city: "Munich",
        address: "Industriestrasse 9",
        phone: "+49 89 555 0100",
      },
      contact: {
        fullName: "Jan Becker",
        title: "采购经理",
        email: "jan@nordwind.example",
        phone: "+49 89 555 0101",
        linkedinUrl: "https://linkedin.example/in/jan-becker",
      },
    }, { apiBaseUrl: "https://api.aivoya.test", fetch: fetchSpy })

    expect(result).toEqual({ ok: true, lead: { id: "lead-1" }, duplicate: true })
  })

  it("returns the client malformed-response error when manual customer success is incomplete", async () => {
    const result = await createManualCustomer({
      company: { name: "Nordwind Automotive GmbH" },
      contact: { fullName: "Jan Becker" },
    }, {
      fetch: async () => jsonResponse({ ok: true, lead: { id: "lead-1" } }, 201),
    })

    expect(result).toEqual({
      ok: false,
      error: {
        category: "malformed_provider_response",
        message: "Task 3 API returned a non-JSON response.",
        retryable: false,
      },
    })
  })

  it.each([
    ["a JSON null body", null],
    ["a JSON array body", []],
    ["an array-shaped lead", { ok: true, lead: [], duplicate: false }],
  ])("rejects %s instead of returning a phantom manual customer", async (_name, body) => {
    await expect(createManualCustomer({
      company: { name: "Nordwind Automotive GmbH" },
      contact: { fullName: "Jan Becker" },
    }, {
      fetch: async () => jsonResponse(body, 201),
    })).resolves.toEqual({
      ok: false,
      error: {
        category: "malformed_provider_response",
        message: "Task 3 API returned a non-JSON response.",
        retryable: false,
      },
    })
  })
})

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}
