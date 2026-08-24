import { describe, expect, it, vi } from "vitest"

import {
  createInMemorySearchLeadsRepository,
  createInMemorySearchLeadsRepositoryFactory,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  ManualCustomerIdentityAmbiguityError,
  sharedSearchCacheKey,
} from "./search-leads-api"
import type { SaveManualCustomerInput, SearchLeadsFetch } from "./search-leads-api"
import { createSearchOrchestrationShadowService } from "./search-orchestration-shadow-service"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

async function readJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>
}

function withoutVolatileRecordTimestamps(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutVolatileRecordTimestamps)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => key !== "createdAt" && key !== "updatedAt")
    .map(([key, item]) => [key, withoutVolatileRecordTimestamps(item)]))
}

describe("shared search cache identity", () => {
  it("uses a SHA-256 semantic key while preserving equivalent-query reuse", () => {
    const distributor = sharedSearchCacheKey({
      query: "HVAC distributors located in Little Rock Arkansas",
      limit: 20,
      country: "United States",
      location: "Little Rock, Arkansas",
    })
    const distribution = sharedSearchCacheKey({
      query: "Little Rock Arkansas HVAC distribution companies",
      limit: 20,
      country: "United States",
      location: "Little Rock, Arkansas",
    })
    const differentProduct = sharedSearchCacheKey({
      query: "commercial cleaning distributors in Little Rock Arkansas",
      limit: 20,
      country: "United States",
      location: "Little Rock, Arkansas",
    })

    expect(distributor).toMatch(/^search:shared-search-v2:[a-f0-9]{64}$/)
    expect(distribution).toBe(distributor)
    expect(differentProduct).not.toBe(distributor)
  })
})

function outscraperResponse() {
  return {
    data: [[
      {
        place_id: "maps-1",
        name: "Little Rock HVAC Supply",
        full_address: "1200 Industrial Dr, Little Rock, AR 72201, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://littlerockhvacsupply.example",
        phone: "+1 501-555-0100",
        type: "HVAC distributor",
        rating: 4.7,
        reviews: 86,
      },
      {
        place_id: "maps-2",
        name: "Little Rock HVAC Supply",
        full_address: "1200 Industrial Dr, Little Rock, AR 72201, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://littlerockhvacsupply.example",
        phone: "+1 501-555-0100",
        type: "HVAC distributor",
      },
    ]],
  }
}

function apolloResponse() {
  return {
    people: [{
      id: "apollo-person-1",
      name: "Morgan Chen",
      first_name: "Morgan",
      last_name: "Chen",
      title: "Procurement Manager",
      email: "morgan.chen@littlerockhvacsupply.example",
      email_status: "verified",
      linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
      city: "Little Rock",
      state: "Arkansas",
      country: "United States",
      organization: {
        id: "apollo-org-1",
        name: "Little Rock HVAC Supply",
        primary_domain: "littlerockhvacsupply.example",
        website_url: "https://littlerockhvacsupply.example",
        industry: "Wholesale HVAC distribution",
      },
    }],
  }
}

function importYetiCompanyResponse() {
  return {
    data: [{
      key: "great-lakes-hvac-supply",
      title: "Great Lakes HVAC Supply",
      company_link: "https://data.importyeti.com/company/great-lakes-hvac-supply",
      company_website: "https://greatlakeshvacsupply.example",
      company_address: "1200 Industrial Dr, Little Rock, Arkansas, United States",
      company_country: "United States",
      product_description: "HVAC equipment, condenser parts, air conditioning components",
      hs_code: "8415",
      doc_count: 18,
      total_shipments: 18,
      total_suppliers: 3,
      supplier_country: "China",
    }],
  }
}

describe("manual customer creation", () => {
  const actor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" as const }
  const now = "2026-08-04T15:00:00.000Z"

  function contextWithManualSave() {
    const repository = createInMemorySearchLeadsRepository()
    const saveManualCustomer = vi.fn(async (input: {
      customer: {
        company: { name: string; website?: string }
        contact: { fullName: string; email?: string }
      }
      source: { id: string }
      evidence: { id: string; sourceId: string }
      createdAt: string
    }) => ({
      duplicate: false,
      lead: {
        id: "lead-manual-a",
        companyId: "company-manual-a",
        contactId: "contact-manual-a",
        stage: "new" as const,
        sourceIds: [input.source.id],
        evidenceIds: [input.evidence.id],
        scores: { credibility: 58, maturity: 25, priority: 42, reasons: ["Manual customer entry"] },
        verificationStatus: "unknown" as const,
        createdByUserId: actor.userId,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
        company: {
          id: "company-manual-a",
          name: input.customer.company.name,
          normalizedName: "nordwind automotive gmbh",
          website: input.customer.company.website,
          sourceIds: [input.source.id],
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
        contact: {
          id: "contact-manual-a",
          companyId: "company-manual-a",
          fullName: input.customer.contact.fullName,
          email: input.customer.contact.email,
          verificationStatus: "unknown" as const,
          sourceIds: [input.source.id],
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
        evidence: [{
          ...input.evidence,
          leadId: "lead-manual-a",
          companyId: "company-manual-a",
          contactId: "contact-manual-a",
        }],
      },
    }))
    Object.assign(repository, { saveManualCustomer })
    return {
      repository,
      saveManualCustomer,
      context: createSearchLeadsServerContext({ actor, repository, now: () => now }),
    }
  }

  it("accepts an allowlisted structured manual customer and derives audit state on the server", async () => {
    const { context, saveManualCustomer } = contextWithManualSave()
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: {
          name: "  Nordwind Automotive GmbH  ",
          website: "https://nordwind.example",
          ignored: "company-injection",
        },
        contact: {
          fullName: "  Jan Becker  ",
          email: "JAN@NORDWIND.EXAMPLE",
          linkedinUrl: "http://linkedin.example/in/jan-becker",
          ignored: "contact-injection",
        },
        tenantId: "tenant-attacker",
        createdByUserId: "user-attacker",
        stage: "qualified",
        scores: { priority: 100 },
        verificationStatus: "verified",
        sourceIds: ["source-attacker"],
        evidenceIds: ["evidence-attacker"],
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body).toMatchObject({ ok: true, duplicate: false })
    expect(saveManualCustomer).toHaveBeenCalledWith(expect.objectContaining({
      actor,
      customer: {
        company: { name: "Nordwind Automotive GmbH", website: "https://nordwind.example" },
        contact: {
          fullName: "Jan Becker",
          email: "jan@nordwind.example",
          linkedinUrl: "http://linkedin.example/in/jan-becker",
        },
      },
      createdAt: now,
      source: expect.objectContaining({
        providerId: "manual",
        operation: "manual_customer_entry",
        mode: "manual",
        status: "completed",
        capturedAt: now,
      }),
      evidence: expect.objectContaining({
        providerId: "manual",
        confidence: 0.58,
        capturedAt: now,
      }),
    }))
    expect(JSON.stringify(saveManualCustomer.mock.calls[0]?.[0])).not.toContain("attacker")
  })

  it("persists only server-derived state for a structured manual customer", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ actor, repository, now: () => now })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: { name: "Nordwind Automotive GmbH", website: "https://nordwind.example" },
        contact: { fullName: "Jan Becker", email: "jan@nordwind.example" },
        tenantId: "tenant-attacker",
        createdByUserId: "user-attacker",
        stage: "qualified",
        scores: { credibility: 100, maturity: 100, priority: 100, reasons: ["attacker"] },
        verificationStatus: "verified",
        sourceIds: ["source-attacker"],
        evidenceIds: ["evidence-attacker"],
      }),
    }), context)
    const body = await readJson(response)
    const persisted = await repository.listLeads()

    expect(response.status).toBe(201)
    expect(body).toMatchObject({ ok: true, duplicate: false })
    expect(persisted).toEqual([
      expect.objectContaining({
        stage: "new",
        verificationStatus: "unknown",
        createdByUserId: "sales-a",
        company: expect.objectContaining({ name: "Nordwind Automotive GmbH" }),
        contact: expect.objectContaining({ fullName: "Jan Becker" }),
        evidence: [expect.objectContaining({ providerId: "manual", confidence: 0.58 })],
      }),
    ])
    expect(JSON.stringify(persisted)).not.toContain("attacker")
  })

  it("returns a sanitized conflict when a manual customer email belongs to another company", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ actor, repository, now: () => now })
    const create = (company: string, website: string) => handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: { name: company, website },
        contact: { fullName: "Jan Becker", email: "secret-collision@nordwind.example" },
      }),
    }), context)

    const first = await create("Nordwind Automotive GmbH", "https://nordwind.example")
    const conflict = await create("Southwind Automotive GmbH", "https://southwind.example")
    const body = await readJson(conflict)
    const persisted = await repository.listLeads()

    expect(first.status).toBe(201)
    expect(conflict.status).toBe(409)
    expect(body.error).toEqual({
      providerId: "task3",
      category: "duplicate_request",
      message: "Contact email is already assigned to another company.",
      retryable: false,
    })
    expect(JSON.stringify(body)).not.toMatch(/secret-collision|nordwind|southwind|prisma|p2002/i)
    expect(persisted).toHaveLength(1)
    expect(persisted[0]).toMatchObject({
      company: { name: "Nordwind Automotive GmbH" },
      contact: { fullName: "Jan Becker", sourceIds: expect.any(Array) },
    })
    expect(persisted[0]?.contact?.companyId).toBe(persisted[0]?.company.id)
    expect(persisted[0]?.contact?.sourceIds).toHaveLength(1)
  })

  it("returns a sanitized conflict when manual identifiers bridge multiple records", async () => {
    const repository = createInMemorySearchLeadsRepository()
    Object.assign(repository, {
      saveManualCustomer: vi.fn(async () => {
        throw new ManualCustomerIdentityAmbiguityError()
      }),
    })
    const context = createSearchLeadsServerContext({ actor, repository, now: () => now })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: { name: "Secret Bridge Company", website: "https://secret-bridge.example" },
        contact: { fullName: "Secret Person", email: "secret@secret-bridge.example" },
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(409)
    expect(body.error).toEqual({
      providerId: "task3",
      category: "duplicate_request",
      message: "Manual customer matches multiple existing records.",
      retryable: false,
    })
    expect(JSON.stringify(body)).not.toMatch(/secret|bridge\.example|prisma|p2002/i)
  })

  it("keeps in-memory manual customer writes atomic when evidence construction throws", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const failedInput = inMemoryManualCustomerInput("source-failed")
    Object.defineProperty(failedInput.evidence, "id", {
      enumerable: true,
      get() {
        throw new Error("forced evidence failure")
      },
    })

    await expect(repository.saveManualCustomer(failedInput)).rejects.toThrow("forced evidence failure")
    expect(await repository.getSource("source-failed")).toBeNull()
    expect(await repository.listLeads()).toEqual([])

    const saved = await repository.saveManualCustomer(inMemoryManualCustomerInput("source-success"))
    expect(saved.duplicate).toBe(false)
    expect(saved.lead.company.sourceIds).toEqual(["source-success"])
    expect(saved.lead.contact.sourceIds).toEqual(["source-success"])
  })

  it("keeps in-memory manual customer state atomic on a cross-company email collision", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const first = await repository.saveManualCustomer(inMemoryManualCustomerInput("source-original"))

    await expect(repository.saveManualCustomer(inMemoryManualCustomerInput("source-collision", {
      company: { name: "Southwind Automotive GmbH", website: "https://southwind.example" },
    }))).rejects.toThrow("Contact email is already assigned to another company")

    expect(await repository.getSource("source-collision")).toBeNull()
    expect(await repository.listLeads()).toEqual([
      expect.objectContaining({
        id: first.lead.id,
        company: expect.objectContaining({
          id: first.lead.company.id,
          sourceIds: ["source-original"],
        }),
        contact: expect.objectContaining({
          id: first.lead.contact.id,
          companyId: first.lead.company.id,
          sourceIds: ["source-original"],
        }),
      }),
    ])
  })

  it.each([
    ["company.name", { company: { name: "   " }, contact: { fullName: "Jan Becker" } }],
    ["contact.fullName", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "\n\t" } }],
  ])("requires trimmed %s for a structured manual customer", async (field, body) => {
    const { context, saveManualCustomer } = contextWithManualSave()
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }), context)
    const responseBody = await readJson(response)

    expect(response.status).toBe(400)
    expect(responseBody.error).toMatchObject({ category: "validation_failed" })
    expect(JSON.stringify(responseBody.error)).toContain(field)
    expect(JSON.stringify(responseBody)).not.toMatch(/prisma|p2002|outscraper|apollo/i)
    expect(saveManualCustomer).not.toHaveBeenCalled()
  })

  it.each([
    ["contact.email", "not-an-email", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: "not-an-email" } }],
    ["contact.email", "jan@localhost", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: "jan@localhost" } }],
    ["contact.email", "domain path", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: "jan@nordwind.example/path" } }],
    ["contact.email", "leading hyphen", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: "jan@-nordwind.example" } }],
    ["contact.email", "trailing hyphen", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: "jan@nordwind-.example" } }],
    ["contact.email", "underscore", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: "jan@nord_wind.example" } }],
    ["contact.email", "long DNS label", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: `jan@${"d".repeat(64)}.example` } }],
    ["company.website", "javascript:", { company: { name: "Nordwind Automotive GmbH", website: "javascript:alert(1)" }, contact: { fullName: "Jan Becker" } }],
    ["contact.linkedinUrl", "https:", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", linkedinUrl: "ftp://linkedin.example/jan" } }],
  ])("rejects unsafe or implausible manual customer %s values using the public validation error (%s)", async (field, _case, body) => {
    const { context, saveManualCustomer } = contextWithManualSave()
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }), context)
    const responseBody = await readJson(response)

    expect(response.status).toBe(400)
    expect(responseBody.error).toMatchObject({ category: "validation_failed" })
    expect(JSON.stringify(responseBody.error)).toContain(field)
    expect(JSON.stringify(responseBody)).not.toMatch(/prisma|p2002|outscraper|apollo/i)
    expect(saveManualCustomer).not.toHaveBeenCalled()
  })

  it.each([
    ["company.name", { company: { name: "C".repeat(161) }, contact: { fullName: "Jan Becker" } }],
    ["contact.fullName", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "J".repeat(161) } }],
    ["contact.title", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", title: "T".repeat(121) } }],
    ["company.category", { company: { name: "Nordwind Automotive GmbH", category: "C".repeat(121) }, contact: { fullName: "Jan Becker" } }],
    ["company.country", { company: { name: "Nordwind Automotive GmbH", country: "C".repeat(121) }, contact: { fullName: "Jan Becker" } }],
    ["company.state", { company: { name: "Nordwind Automotive GmbH", state: "S".repeat(121) }, contact: { fullName: "Jan Becker" } }],
    ["company.city", { company: { name: "Nordwind Automotive GmbH", city: "C".repeat(121) }, contact: { fullName: "Jan Becker" } }],
    ["company.phone", { company: { name: "Nordwind Automotive GmbH", phone: "1".repeat(121) }, contact: { fullName: "Jan Becker" } }],
    ["contact.phone", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", phone: "1".repeat(121) } }],
    ["contact.email", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", email: `${"a".repeat(243)}@example.com` } }],
    ["company.address", { company: { name: "Nordwind Automotive GmbH", address: "A".repeat(501) }, contact: { fullName: "Jan Becker" } }],
    ["company.website", { company: { name: "Nordwind Automotive GmbH", website: `https://example.com/${"a".repeat(2029)}` }, contact: { fullName: "Jan Becker" } }],
    ["contact.linkedinUrl", { company: { name: "Nordwind Automotive GmbH" }, contact: { fullName: "Jan Becker", linkedinUrl: `https://linkedin.example/${"a".repeat(2024)}` } }],
  ])("enforces the manual customer length limit for %s", async (field, body) => {
    const { context, saveManualCustomer } = contextWithManualSave()
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }), context)
    const responseBody = await readJson(response)

    expect(response.status).toBe(400)
    expect(responseBody.error).toMatchObject({ category: "validation_failed" })
    expect(JSON.stringify(responseBody.error)).toContain(field)
    expect(saveManualCustomer).not.toHaveBeenCalled()
  })

  it("accepts manual customer values exactly at every documented length limit", async () => {
    const { context, saveManualCustomer } = contextWithManualSave()
    const websitePrefix = "https://example.com/"
    const linkedinPrefix = "https://linkedin.example/"
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: {
          name: "C".repeat(160),
          website: websitePrefix + "w".repeat(2048 - websitePrefix.length),
          category: "G".repeat(120),
          country: "C".repeat(120),
          state: "S".repeat(120),
          city: "Y".repeat(120),
          address: "A".repeat(500),
          phone: "1".repeat(120),
        },
        contact: {
          fullName: "J".repeat(160),
          title: "T".repeat(120),
          email: `${"e".repeat(242)}@example.com`,
          phone: "2".repeat(120),
          linkedinUrl: linkedinPrefix + "l".repeat(2048 - linkedinPrefix.length),
        },
      }),
    }), context)

    expect(response.status).toBe(201)
    expect(saveManualCustomer).toHaveBeenCalledOnce()
  })

  it("keeps the legacy flat manual customer body accepted when contact fields are omitted", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ actor, repository, now: () => now })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: "Legacy Components Ltd",
        website: "legacy-components.example",
        country: "Germany",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body).toMatchObject({
      ok: true,
      duplicate: false,
      lead: expect.objectContaining({
        stage: "new",
        createdByUserId: "sales-a",
        company: expect.objectContaining({ website: "https://legacy-components.example" }),
        contact: expect.objectContaining({ fullName: "联系人待确认" }),
      }),
    })
  })

  it("rejects an explicit non-http scheme in a legacy flat manual customer website", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ actor, repository, now: () => now })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: "Legacy Components Ltd",
        website: "ftp://legacy-components.example/private",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(400)
    expect(body.error).toMatchObject({ category: "validation_failed", retryable: false })
    expect(JSON.stringify(body.error)).toContain("company.website")
    expect(await repository.listLeads()).toEqual([])
  })
})

describe("search orchestration shadow bridge", () => {
  it("reuses a fresh semantically equivalent search from another tenant without invoking providers", async () => {
    const repositories = createInMemorySearchLeadsRepositoryFactory()
    const sharedSearchRepository = repositories.forTenant("__shared_search_cache__")
    const fetch = vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const schedule = vi.fn()
    const env = {
      LEAD_SEARCH_PROVIDER: "outscraper",
      OUTSCRAPER_API_KEY: "test-only",
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
      SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
    }
    const request = (query: string, idempotencyKey: string) => apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ query, limit: 1 }),
    })

    const first = await handleSearchLeadsApiRequest(
      request("HVAC distributors in Little Rock Arkansas", "tenant-a-hvac"),
      createSearchLeadsServerContext({
        actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
        repository: repositories.forTenant("tenant-a"),
        sharedSearchRepository,
        env,
        fetch,
        now: () => "2026-08-24T04:00:00.000Z",
        shadowService: { schedule },
      }),
    )
    const reused = await handleSearchLeadsApiRequest(
      request("Little Rock Arkansas HVAC distribution companies", "tenant-b-hvac"),
      createSearchLeadsServerContext({
        actor: { tenantId: "tenant-b", userId: "sales-b", role: "sales" },
        repository: repositories.forTenant("tenant-b"),
        sharedSearchRepository,
        env,
        fetch,
        now: () => "2026-08-24T04:05:00.000Z",
        shadowService: { schedule },
      }),
    )

    expect(first.status).toBe(201)
    expect((await readJson(first)).results).toHaveLength(1)
    expect(reused.status).toBe(200)
    expect((await readJson(reused)).job).toMatchObject({ cacheState: "search_cache_hit", resultCount: 1 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(schedule).toHaveBeenCalledTimes(2)
    expect(schedule.mock.calls[1]?.[0]).toMatchObject({
      actor: { tenantId: "tenant-b", userId: "sales-b", role: "sales" },
      legacyInput: { query: "Little Rock Arkansas HVAC distribution companies", limit: 1 },
    })
    expect(await repositories.forTenant("tenant-b").listUsage()).toEqual([
      expect.objectContaining({ providerId: "shared-search-cache", cachedCallCount: 1, newCallCount: 0 }),
    ])
  })

  it.each([
    ["has no flags", {}, true, false, false, 0, 0],
    ["has partial flags", {
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
    }, true, false, false, 0, 0],
    ["has no runner", {
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
      SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
    }, false, false, false, 0, 0],
    ["has a planner failure", {
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
      SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
    }, true, true, false, 0, 1],
    ["has a runner rejection", {
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
      SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
    }, true, false, true, 1, 1],
    ["has a runner success", {
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
      SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
    }, true, false, false, 1, 0],
  ])("keeps response bytes and legacy provider calls unchanged when shadow %s", async (
    _label,
    shadowEnv,
    hasRunner,
    plannerFails,
    runnerRejects,
    expectedRunnerCalls,
    expectedFailures,
  ) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-20T08:00:00.000Z"))
    const legacyFetch = vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const shadowedFetch = vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const request = () => apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "shadow-byte-equivalence" },
      body: JSON.stringify({ query: "HVAC distributors in Little Rock Arkansas", limit: 2 }),
    })
    const legacyEnv = { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "test-only" }
    const baseline = await handleSearchLeadsApiRequest(request(), createSearchLeadsServerContext({
      now: () => "2026-08-20T08:00:00.000Z", env: legacyEnv, fetch: legacyFetch,
    }))
    const reportFailure = vi.fn()
    const runner = {
      run: vi.fn(async () => {
        if (runnerRejects) throw new Error("shadow worker unavailable")
      }),
    }
    const shadowService = createSearchOrchestrationShadowService({
      env: shadowEnv,
      ...(hasRunner ? { runner } : {}),
      ...(plannerFails ? { buildIntentV2: () => { throw new Error("invalid V2 intent") } } : {}),
      reportFailure,
    })
    const shadowed = await handleSearchLeadsApiRequest(request(), createSearchLeadsServerContext({
      now: () => "2026-08-20T08:00:00.000Z", env: legacyEnv, fetch: shadowedFetch, shadowService,
    }))
    const baselineBytes = await baseline.text()
    const shadowedBytes = await shadowed.text()
    await vi.runAllTicks()
    await Promise.resolve()
    await Promise.resolve()

    expect(shadowedBytes).toBe(baselineBytes)
    expect(shadowedFetch.mock.calls).toEqual(legacyFetch.mock.calls)
    expect(runner.run).toHaveBeenCalledTimes(expectedRunnerCalls)
    expect(reportFailure).toHaveBeenCalledTimes(expectedFailures)
    vi.useRealTimers()
  })

  it("keeps the finalized legacy response unchanged while starting an enabled shadow run", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(
      String(input).includes("mixed_people") ? apolloResponse() : outscraperResponse(),
    ), { status: 200, headers: { "Content-Type": "application/json" } }))
    const request = () => apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "shadow-legacy-response" },
      body: JSON.stringify({ query: "HVAC distributors in Little Rock Arkansas", limit: 2, location: "Little Rock, Arkansas", country: "United States" }),
    })
    const baseline = await handleSearchLeadsApiRequest(request(), createSearchLeadsServerContext({
      now: () => "2026-08-20T08:00:00.000Z",
      env: { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "test-only", LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "test-only" },
      fetch,
    }))
    const schedule = vi.fn()
    const shadowed = await handleSearchLeadsApiRequest(request(), createSearchLeadsServerContext({
      now: () => "2026-08-20T08:00:00.000Z",
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "test-only",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "test-only",
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      },
      shadowService: { schedule },
      fetch,
    }))

    const baselineBody = await baseline.json() as Record<string, unknown>
    const shadowedBody = await shadowed.json() as Record<string, unknown>

    expect(withoutVolatileRecordTimestamps(shadowedBody)).toEqual(withoutVolatileRecordTimestamps(baselineBody))
    expect(shadowedBody).toMatchObject({
      ok: true,
      results: [expect.objectContaining({
        company: expect.objectContaining({
          name: "Little Rock HVAC Supply",
          category: "HVAC distributor",
          city: "Little Rock",
          state: "Arkansas",
          country: "United States",
          phone: "+1 501-555-0100",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          title: "Procurement Manager",
          email: "morgan.chen@littlerockhvacsupply.example",
          linkedinUrl: "https://www.linkedin.com/in/morgan-chen-procurement",
        }),
        scores: {
          credibility: 95,
          maturity: 100,
          priority: 97,
          reasons: [
            "官网/域名已找到",
            "公开电话可用于电话或 WhatsApp 复核",
            "已找到采购相关联系人邮箱",
            "Procurement Manager 符合采购/负责人角色",
          ],
        },
      })],
    })
    expect(JSON.stringify(shadowedBody)).not.toContain("diagnostics")
    expect(schedule).toHaveBeenCalledWith(expect.objectContaining({
      jobId: expect.any(String),
      legacyResults: expect.any(Array),
    }))
    expect(schedule.mock.calls[0]?.[0]?.legacyInput).toEqual({
      query: "HVAC distributors in Little Rock Arkansas",
      limit: 2,
      location: "Little Rock, Arkansas",
      country: "United States",
      buyerType: "",
      radiusMiles: undefined,
    })
  })

  it("returns the legacy response when an injected shadow scheduler fails", async () => {
    const schedule = vi.fn(() => { throw new Error("provider failed") })
    const fetch = vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }),
    }), createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "test-only",
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      },
      shadowService: { schedule },
      fetch,
      now: () => "2026-08-20T08:00:00.000Z",
    }))

    expect(response.status).toBe(201)
    expect((await readJson(response)).ok).toBe(true)
  })

  it("does not schedule a second V2 provider run for an idempotency-hit response", async () => {
    const schedule = vi.fn()
    const fetch = vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "test-only",
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      },
      shadowService: { schedule },
      fetch,
      now: () => "2026-08-20T08:00:00.000Z",
    })
    const request = () => apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "shadow-replay" },
      body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }),
    })

    await handleSearchLeadsApiRequest(request(), context)
    const replay = await handleSearchLeadsApiRequest(request(), context)

    expect((await readJson(replay)).job).toMatchObject({ cacheState: "idempotency_hit" })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(schedule).toHaveBeenCalledTimes(1)
  })

  it("isolates runner mutation from cached legacy results and idempotent replays", async () => {
    const runner = {
      run: vi.fn(async (input) => {
        const result = input.legacyResults[0]
        if (result) (result.company as { name: string }).name = "MUTATED BY SHADOW"
      }),
    }
    const context = createSearchLeadsServerContext({
      now: () => "2026-08-20T08:00:00.000Z",
      env: { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "test-only" },
      fetch: vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
        status: 200, headers: { "Content-Type": "application/json" },
      })),
      shadowService: createSearchOrchestrationShadowService({
        env: {
          SEARCH_ORCHESTRATION_V2_SHADOW: "true",
          SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
          SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
        },
        runner,
      }),
    })
    const request = () => apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "shadow-mutation-isolation" },
      body: JSON.stringify({ query: "HVAC distributors in Chicago", limit: 2 }),
    })

    const first = await readJson(await handleSearchLeadsApiRequest(request(), context))
    await Promise.resolve()
    const replay = await readJson(await handleSearchLeadsApiRequest(request(), context))
    await Promise.resolve()

    expect((first.results as Array<{ company: { name: string } }>)[0]?.company.name).not.toBe("MUTATED BY SHADOW")
    expect((replay.results as Array<{ company: { name: string } }>)[0]?.company.name).not.toBe("MUTATED BY SHADOW")
    expect(replay.job).toMatchObject({ cacheState: "idempotency_hit" })
  })

  it("does not rerun V2 for a mismatched idempotent request", async () => {
    const schedule = vi.fn()
    const context = createSearchLeadsServerContext({
      now: () => "2026-08-20T08:00:00.000Z",
      env: { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "test-only" },
      fetch: vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), {
        status: 200, headers: { "Content-Type": "application/json" },
      })),
      shadowService: { schedule },
    })
    const request = (query: string) => apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "authoritative-shadow-query" },
      body: JSON.stringify({ query, limit: 2 }),
    })

    await handleSearchLeadsApiRequest(request("HVAC distributors in Chicago"), context)
    await handleSearchLeadsApiRequest(request("bookkeeping software buyers in Miami"), context)

    expect(schedule).toHaveBeenCalledTimes(1)
    expect(schedule.mock.calls[0]?.[0].legacyInput.query).toBe("HVAC distributors in Chicago")
  })
})

function inMemoryManualCustomerInput(
  sourceId: string,
  overrides: {
    company?: Partial<SaveManualCustomerInput["customer"]["company"]>
    contact?: Partial<SaveManualCustomerInput["customer"]["contact"]>
  } = {},
): SaveManualCustomerInput {
  return {
    actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
    customer: {
      company: { name: "Nordwind Automotive GmbH", website: "https://nordwind.example", ...overrides.company },
      contact: { fullName: "Jan Becker", email: "jan@nordwind.example", ...overrides.contact },
    },
    source: {
      id: sourceId,
      providerId: "manual",
      operation: "manual_customer_entry",
      mode: "manual",
      status: "completed",
      capturedAt: "2026-08-04T15:00:00.000Z",
      license: "User provided business contact; tenant is responsible for source permission.",
    },
    evidence: {
      id: `evidence-${sourceId}`,
      providerId: "manual",
      sourceId,
      claim: "Manual customer fixture.",
      capturedAt: "2026-08-04T15:00:00.000Z",
      confidence: 0.58,
      license: "User provided business contact; tenant is responsible for source permission.",
    },
    createdAt: "2026-08-04T15:00:00.000Z",
  }
}

describe("Task 3 search and leads API", () => {
  it("keeps qualified local leads first and appends unverified Outscraper discovery candidates without extra enrichment", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname.includes("mixed_people")) {
        return new Response(JSON.stringify({ people: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      if (!url.pathname.includes("google-maps-search")) return new Response("unexpected provider", { status: 500 })
      const query = url.searchParams.get("query") ?? ""
      const payload = query.includes("commercial kitchen equipment suppliers")
        ? {
            data: [[{
              place_id: "maps-expanded-1",
              name: "Chicago Restaurant Equipment Freight",
              full_address: "200 Warehouse Road, Chicago, IL, United States",
              city: "Chicago",
              state: "Illinois",
              country: "United States",
              type: "Freight and restaurant equipment logistics",
            }]],
          }
        : {
            data: [[
              {
                place_id: "maps-qualified-1",
                name: "Chicago Kitchen Equipment Supply",
                full_address: "100 Kitchen Way, Chicago, IL, United States",
                city: "Chicago",
                state: "Illinois",
                country: "United States",
                type: "Restaurant equipment distributor",
              },
              {
                place_id: "maps-filtered-1",
                name: "Chicago Restaurant Equipment Freight",
                full_address: "200 Warehouse Road, Chicago, IL, United States",
                city: "Chicago",
                state: "Illinois",
                country: "United States",
                type: "Freight and restaurant equipment logistics",
              },
            ]],
          }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        OUTSCRAPER_EXPANSION_QUERY_LIMIT: "2",
      },
      fetch: fetchSpy,
      now: () => "2026-08-19T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "restaurant equipment distributors in Chicago",
        country: "United States",
        location: "Chicago, Illinois",
        limit: 2,
      }),
    }), context)
    const body = await readJson(response)
    const results = body.results as Array<{ company: { name: string }; discoveryTier: string }>
    const mapsCalls = fetchSpy.mock.calls.filter((call) => String(call[0]).includes("google-maps-search"))
    const apolloCalls = fetchSpy.mock.calls.filter((call) => String(call[0]).includes("mixed_people"))

    expect(response.status).toBe(201)
    expect(results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Chicago Kitchen Equipment Supply" }),
        discoveryTier: "qualified",
      }),
      expect.objectContaining({
        company: expect.objectContaining({ name: "Chicago Restaurant Equipment Freight" }),
        discoveryTier: "expanded",
      }),
    ])
    expect(mapsCalls).toHaveLength(2)
    expect(apolloCalls).toHaveLength(1)
  })

  it("keeps qualified results when an optional expansion query fails and caps expansion request size", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname.includes("mixed_people")) {
        return new Response(JSON.stringify({ people: [] }), { status: 200 })
      }
      if (!url.pathname.includes("google-maps-search")) return new Response("unexpected provider", { status: 500 })
      const query = url.searchParams.get("query") ?? ""
      if (query.includes("commercial kitchen equipment suppliers")) {
        return new Response(JSON.stringify({ error: "temporary outage" }), { status: 503 })
      }
      return new Response(JSON.stringify({ data: [[{
        place_id: "maps-qualified-only",
        name: "Chicago Kitchen Equipment Supply",
        full_address: "100 Kitchen Way, Chicago, IL, United States",
        city: "Chicago",
        state: "Illinois",
        country: "United States",
        type: "Restaurant equipment distributor",
      }]] }), { status: 200 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        OUTSCRAPER_EXPANSION_QUERY_LIMIT: "3",
        OUTSCRAPER_EXPANSION_RESULT_LIMIT: "2",
      },
      fetch: fetchSpy,
      now: () => "2026-08-19T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "restaurant equipment distributors in Chicago",
        country: "United States",
        location: "Chicago, Illinois",
        limit: 5,
      }),
    }), context)
    const body = await readJson(response)
    const mapsCalls = fetchSpy.mock.calls
      .map(([input]) => new URL(String(input)))
      .filter((url) => url.pathname.includes("google-maps-search"))
    expect(response.status).toBe(201)
    expect(body.job).toMatchObject({ status: "completed", resultCount: 1 })
    expect(body.results).toHaveLength(1)
    expect(mapsCalls[0]?.searchParams.get("limit")).toBe("5")
    expect(mapsCalls.slice(1).every((url) => url.searchParams.get("limit") === "2")).toBe(true)
  })

  it("requests the full target page from ImportYeti even when the configured URL contains a stale page size", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (!url.pathname.includes("powerquery/us-import/companies")) {
        return new Response("unexpected provider", { status: 500 })
      }
      return new Response(JSON.stringify({
        data: Array.from({ length: 100 }, (_, index) => ({
          key: `importer-${index + 1}`,
          title: `Verified Importer ${index + 1}`,
          company_country: "United States",
          company_state: "Illinois",
          company_city: "Chicago",
          company_address: `${index + 1} Industry Way, Chicago, Illinois, United States`,
          product_description: "Automotive replacement parts",
        })),
      }), {
        status: 200,
        headers: { "Content-Type": "application/json", "x-request-id": "iy-full-page" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.com/v1.0/powerquery/us-import/companies?page_size=10&offset=40",
      },
      fetch: fetchSpy,
      now: () => "2026-08-19T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "automotive parts importers in Chicago",
        country: "United States",
        location: "Chicago, Illinois",
        limit: 100,
        detailLevel: "discovery",
      }),
    }), context)
    const body = await readJson(response)
    const importYetiUrl = new URL(String(fetchSpy.mock.calls[0]?.[0]))

    expect(response.status).toBe(201)
    expect(importYetiUrl.searchParams.get("page_size")).toBe("100")
    expect(importYetiUrl.searchParams.get("offset")).toBe("0")
    expect(body.job).toMatchObject({ resultCount: 100 })
    expect(body.results).toHaveLength(100)
    expect((body.results as Array<{ intelligence: { dataSources: string[] } }>).every((result) =>
      result.intelligence.dataSources.includes("importyeti"),
    )).toBe(true)
  })

  it("preserves the requested company pool while limiting automatic Apollo enrichment to its configured budget", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({
          data: [[1, 2, 3].map((index) => ({
            place_id: `maps-budget-${index}`,
            name: `Chicago Tire Distributor ${index}`,
            full_address: `${index} Industry Way, Chicago, IL, United States`,
            city: "Chicago",
            state: "Illinois",
            country: "United States",
            type: "Tire distributor",
          }))],
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({ people: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response("unexpected provider", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        APOLLO_AUTO_ENRICH_LIMIT: "1",
      },
      fetch: fetchSpy,
      now: () => "2026-08-19T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "tire distributors in Chicago",
        country: "United States",
        location: "Chicago, Illinois",
        limit: 3,
      }),
    }), context)
    const body = await readJson(response)
    const apolloCalls = fetchSpy.mock.calls.filter((call) => String(call[0]).includes("mixed_people"))

    expect(response.status).toBe(201)
    expect(body.job).toMatchObject({ resultCount: 3 })
    expect(body.results).toHaveLength(3)
    expect(apolloCalls).toHaveLength(1)
  })

  it("preserves ImportYeti candidates while limiting automatic Outscraper company verification to its configured budget", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [1, 2, 3].map((index) => ({
            key: `iy-budget-${index}`,
            title: `Chicago Tire Importer ${index}`,
            company_country: "United States",
            company_state: "Illinois",
            company_city: "Chicago",
            company_address: `${index} Trade Way, Chicago, Illinois, United States`,
            product_description: "Tires and automotive parts",
          })),
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({
          data: [[{
            name: "Chicago Tire Importer 1",
            full_address: "1 Trade Way, Chicago, IL, United States",
            city: "Chicago",
            state: "Illinois",
            country: "United States",
            type: "Tire distributor",
          }]],
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      return new Response("unexpected provider", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        OUTSCRAPER_COMPANY_VERIFICATION_LIMIT: "1",
      },
      fetch: fetchSpy,
      now: () => "2026-08-19T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "tire distributors in Chicago",
        country: "United States",
        location: "Chicago, Illinois",
        limit: 3,
      }),
    }), context)
    const body = await readJson(response)
    const mapsCalls = fetchSpy.mock.calls.filter((call) => String(call[0]).includes("google-maps-search"))

    expect(response.status).toBe(201)
    expect(body.job).toMatchObject({ resultCount: 3 })
    expect(body.results).toHaveLength(3)
    expect(mapsCalls).toHaveLength(1)
  })

  it("chains ImportYeti buyer discovery through Outscraper verification, Apollo contacts, ZeroBounce email verification, and outreach intelligence", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify(importYetiCompanyResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-request-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-1" },
        })
      }
      if (url.includes("zerobounce.net/v2/validate")) {
        return new Response(JSON.stringify({
          status: "valid",
          address: "morgan.chen@littlerockhvacsupply.example",
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "zb-request-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-importyeti-hvac",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual(expect.arrayContaining([
      expect.stringContaining("powerquery/us-import/companies"),
      expect.stringContaining("google-maps-search"),
      expect.stringContaining("mixed_people/api_search"),
      expect.stringContaining("zerobounce.net/v2/validate"),
    ]))
    const importYetiCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("powerquery/us-import/companies")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(importYetiCall?.[1]).toMatchObject({
      method: "GET",
      headers: expect.objectContaining({
        "Accept": "application/json",
        "IYApiKey": "importyeti_secret",
      }),
    })
    const importYetiUrl = new URL(String(importYetiCall?.[0]))
    expect(importYetiUrl.searchParams.get("product_description")).toBe("HVAC air conditioning equipment")
    expect(importYetiUrl.searchParams.get("supplier_country")).toBe("China")

    expect(JSON.stringify(body)).not.toContain("importyeti_secret")
    expect(JSON.stringify(body)).not.toContain("outscraper_secret")
    expect(JSON.stringify(body)).not.toContain("apollo_secret")
    expect(JSON.stringify(body)).not.toContain("zerobounce_secret")
    expect(body.job).toMatchObject({
      status: "completed",
      resultCount: 1,
    })
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Great Lakes HVAC Supply",
          importYetiSlug: "great-lakes-hvac-supply",
          domain: "littlerockhvacsupply.example",
          phone: "+1 501-555-0100",
          city: "Little Rock",
          state: "Arkansas",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          title: "Procurement Manager",
          verificationStatus: "verified",
        }),
        verification: expect.objectContaining({
          phone: "risky",
          email: "verified",
          reverseEvidence: "verified",
        }),
        evidence: expect.arrayContaining([
          expect.objectContaining({ providerId: "importyeti" }),
          expect.objectContaining({ providerId: "outscraper" }),
          expect.objectContaining({ providerId: "apollo" }),
          expect.objectContaining({ providerId: "zerobounce" }),
        ]),
        intelligence: expect.objectContaining({
          fitSummary: expect.stringContaining("Great Lakes HVAC Supply"),
          buyingLikelihood: expect.any(String),
          whoToContact: expect.stringContaining("Morgan Chen"),
          outreachAngle: expect.any(String),
          drafts: expect.objectContaining({
            email: expect.stringContaining("Great Lakes HVAC Supply"),
            linkedin: expect.stringContaining("Morgan"),
            whatsapp: expect.stringContaining("Great Lakes HVAC Supply"),
          }),
        }),
      }),
    ])

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)

    // 5 calls: discovery, company verification, contact enrichment, email
    // verification, plus the Maps top-up search that fills short result lists.
    expect(usageBody.summary).toMatchObject({
      totalCallCount: 5,
      newCallCount: 5,
    })
  })

  it("preserves discovered companies when Apollo authentication fails", async () => {
    let mapsCallCount = 0
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify(importYetiCompanyResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-apollo-failure" },
        })
      }
      if (url.includes("google-maps-search")) {
        mapsCallCount += 1
        const payload = mapsCallCount === 1
          ? {
              data: [[{
                name: "Great Lakes HVAC Supply",
                full_address: "1200 Industrial Dr, Little Rock, AR 72201, United States",
                city: "Little Rock",
                state: "Arkansas",
                country: "United States",
                site: "https://greatlakeshvacsupply.example",
                phone: "+1 501-555-0101",
                type: "HVAC distributor",
              }]],
            }
          : outscraperResponse()
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-apollo-failure" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-auth-failure" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "invalid_apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-08-19T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-apollo-auth-failure",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 2,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.job).toMatchObject({ status: "completed", resultCount: 2 })
    expect(body.results).toEqual(expect.arrayContaining([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Great Lakes HVAC Supply" }),
        verification: expect.objectContaining({ email: "unknown" }),
      }),
      expect.objectContaining({
        company: expect.objectContaining({ name: "Little Rock HVAC Supply" }),
        verification: expect.objectContaining({ email: "unknown" }),
      }),
    ]))
    const results = body.results as Array<{ contact?: unknown }>
    expect(results.every((result) => result.contact === undefined)).toBe(true)
    const apolloCalls = fetchSpy.mock.calls.filter((call) => String(call[0]).includes("mixed_people"))
    expect(apolloCalls).toHaveLength(1)
  })

  it("backfills from Outscraper and Apollo when ImportYeti only returns broad non-buyer companies", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [
            {
              key: "wal-mart",
              title: "Wal Mart",
              company_country: "United States",
              company_state: "Arkansas",
              company_city: "Little Rock",
              company_address: "Little Rock, Arkansas, United States",
              company_website: "https://walmart.com",
              buyer_type: "retailer",
              product_description: "Plastic toys and consumer goods",
              total_shipments: 27008,
            },
            {
              key: "dhy-shipping-line",
              title: "Dhy Shipping Line",
              company_country: "United States",
              company_state: "Arkansas",
              company_city: "Little Rock",
              company_address: "Little Rock, Arkansas, United States",
              product_description: "Sofa wood documents",
              total_shipments: 21199,
            },
          ],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-broad-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-backfill-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-backfill-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-backfill-hvac",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas, need purchasing managers",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Little Rock HVAC Supply",
          city: "Little Rock",
          state: "Arkansas",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          title: "Procurement Manager",
        }),
      }),
    ])
    expect(JSON.stringify(body)).not.toContain("Wal Mart")
    expect(JSON.stringify(body)).not.toContain("Dhy Shipping Line")
  })

  it("uses OpenAI as an evidence interpretation step when configured without making it the data source", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify(importYetiCompanyResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-request-llm" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-llm" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-llm" },
        })
      }
      if (url.includes("api.openai.com/v1/responses")) {
        return new Response(JSON.stringify({
          id: "resp_test_1",
          output_text: JSON.stringify({
            fitSummary: "OpenAI: HVAC 买家与工厂能力高度匹配。",
            buyingLikelihood: "高",
            whyMatches: ["贸易证据显示 HVAC 相关进口", "公开资料确认美国本地业务"],
            evidenceSummary: ["ImportYeti buyer discovery", "Outscraper business verification"],
            whoToContact: "Morgan Chen · Procurement Manager",
            outreachAngle: "用替代供应商、样品速度和 MOQ 切入。",
            drafts: {
              email: "Subject: Great Lakes HVAC Supply HVAC supplier option",
              linkedin: "Hi Morgan, can I share a supplier option?",
              whatsapp: "Hi Morgan, we can share HVAC catalog and lead times.",
            },
          }),
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "openai-request-llm" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        OPENAI_API_KEY: "openai_secret",
        OPENAI_MODEL: "gpt-test",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-openai-hvac",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    const openAiCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("api.openai.com/v1/responses")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(openAiCall).toBeDefined()
    expect(openAiCall?.[1]).toMatchObject({
      method: "POST",
      headers: expect.objectContaining({
        "Authorization": "Bearer openai_secret",
        "Content-Type": "application/json",
      }),
    })
    expect(JSON.stringify(body)).not.toContain("openai_secret")
    const openAiBody = JSON.parse(String(openAiCall?.[1]?.body))
    expect(JSON.stringify(openAiBody)).toContain("Simplified Chinese")
    expect(body.results).toEqual([
      expect.objectContaining({
        intelligence: expect.objectContaining({
          fitSummary: "OpenAI: HVAC 买家与工厂能力高度匹配。",
          buyingLikelihood: "高",
          dataSources: ["importyeti", "outscraper", "apollo", "openai"],
          drafts: expect.objectContaining({
            email: expect.stringContaining("主题：给 Great Lakes HVAC Supply 的供应商备选方案"),
            linkedin: expect.stringContaining("方便连接后发您一份简短产品资料吗"),
            whatsapp: expect.stringContaining("需要我先发一份简短资料吗"),
          }),
        }),
      }),
    ])
  })

  it("filters obvious logistics intermediaries and location mismatches before showing customer-search results", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [
            {
              key: "tanera-transport",
              title: "Tanera Transport",
              company_country: "United States",
              company_address: "Diamond Bar, California, United States",
              product_description: "HVAC equipment",
              doc_count: 20,
            },
            {
              key: "lg-sourcing",
              title: "LG Sourcing",
              company_country: "United States",
              company_address: "Little Rock, Arkansas, United States",
              company_website: "https://lgsourcing.example",
              product_description: "air conditioning equipment",
              doc_count: 12,
            },
          ],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-filter-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({
          data: [[{
            place_id: "maps-lg",
            name: "LG Sourcing",
            full_address: "Little Rock, AR, United States",
            city: "Little Rock",
            state: "Arkansas",
            country: "United States",
            site: "https://lgsourcing.example",
            phone: "+1 501-555-1100",
            type: "HVAC appliance distributor",
            rating: 4.5,
            reviews: 41,
          }]],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-lg-1" },
        })
      }
      return new Response(JSON.stringify({ people: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json", "x-request-id": "apollo-empty" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "LG Sourcing",
          city: "Little Rock",
          state: "Arkansas",
        }),
      }),
    ])
    expect(JSON.stringify(body)).not.toContain("Tanera Transport")
  })

  it("does not crash when a verification provider returns an empty JSON object", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [{
            key: "lg-sourcing",
            title: "LG Sourcing",
            company_country: "United States",
            company_address: "Little Rock, Arkansas, United States",
            company_website: "https://lgsourcing.example",
            product_description: "air conditioning equipment",
            doc_count: 12,
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response(JSON.stringify({ people: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 5,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "LG Sourcing",
          state: "Arkansas",
        }),
      }),
    ])
  })

  it("runs an Outscraper-backed search job, enriches contacts with Apollo, dedupes companies, and records usage", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-hvac-little-rock",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        radiusMiles: 25,
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.job).toMatchObject({
      status: "completed",
      resultCount: 1,
      cacheState: "miss",
    })
    expect(JSON.stringify(body)).not.toContain("outscraper_secret")
    expect(JSON.stringify(body)).not.toContain("apollo_secret")
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Little Rock HVAC Supply",
          domain: "littlerockhvacsupply.example",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          email: "morgan.chen@littlerockhvacsupply.example",
        }),
        scores: expect.objectContaining({
          credibility: expect.any(Number),
          maturity: expect.any(Number),
          priority: expect.any(Number),
        }),
      }),
    ])

    const jobId = (body.job as { id: string }).id
    const resultsResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/search-jobs/${jobId}/results`), context)
    const resultsBody = await readJson(resultsResponse)

    expect(resultsResponse.status).toBe(200)
    expect(resultsBody.results).toHaveLength(1)

    const progressResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/search-jobs/${jobId}/progress`), context)
    const progressBody = await readJson(progressResponse)

    expect(progressResponse.status).toBe(200)
    expect(progressBody).toMatchObject({
      ok: true,
      progress: {
        phase: "completed",
        discovered: 2,
        unique: 1,
        processed: 2,
        target: 20,
        estimatedRemainingSeconds: 0,
      },
    })

    const addToLeadPoolResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/search-jobs/${jobId}/lead-pool`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resultIds: [(body.results as Array<{ id: string }>)[0]?.id] }),
    }), context)
    const addToLeadPoolBody = await readJson(addToLeadPoolResponse)

    expect(addToLeadPoolResponse.status).toBe(201)
    expect(addToLeadPoolBody).toMatchObject({ ok: true, createdCount: 1, duplicateCount: 0 })

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)

    expect(usageResponse.status).toBe(200)
    expect(usageBody.summary).toMatchObject({
      totalCallCount: 2,
      newCallCount: 2,
    })
  })

  it("exposes the provider that is actively running before live discovery returns", async () => {
    let resolveDiscovery: ((response: Response) => void) | undefined
    const fetchSpy = vi.fn(() => new Promise<Response>((resolve) => {
      resolveDiscovery = resolve
    }))
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-08-24T09:00:00.000Z",
    })

    const searchPromise = handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-live-progress",
      },
      body: JSON.stringify({ query: "HVAC distributors in Little Rock Arkansas", limit: 20 }),
    }), context)

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce())
    const jobId = "search-job-1cp6y12"
    const progressResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/search-jobs/${jobId}/progress`), context)

    expect(await readJson(progressResponse)).toMatchObject({
      ok: true,
      progress: {
        phase: "discovering",
        providers: [{ providerId: "outscraper", status: "running", raw: 0 }],
      },
    })

    resolveDiscovery?.(new Response(JSON.stringify(outscraperResponse()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    await searchPromise
  })

  it("calls Outscraper Google Maps search with documented query params only", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      id: "outscraper-docs-request-1",
      status: "Success",
      data: [[{
        place_id: "maps-docs-1",
        name: "Arkansas HVAC Supply",
        full_address: "Little Rock, AR, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://arkansashvac.example",
        type: "HVAC distributor",
      }]],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors",
        limit: 5,
        location: "Little Rock, Arkansas",
        country: "United States",
        radiusMiles: 25,
      }),
    }), context)

    expect(response.status).toBe(201)
    const outscraperCall = fetchSpy.mock.calls[0] as unknown as Parameters<SearchLeadsFetch>
    const url = new URL(String(outscraperCall[0]))
    expect(url.origin + url.pathname).toBe("https://api.outscraper.cloud/google-maps-search")
    expect(url.searchParams.get("query")).toContain("HVAC distributors")
    expect(url.searchParams.get("query")).toContain("Little Rock, Arkansas")
    expect(url.searchParams.get("limit")).toBe("5")
    expect(url.searchParams.get("async")).toBe("false")
    expect(url.searchParams.has("location")).toBe(false)
    expect(url.searchParams.has("radius")).toBe(false)
  })

  it("routes Canadian local-service searches to Outscraper and filters to the requested city and province", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response("ImportYeti should not be used for this local-service search", { status: 500 })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({
          id: "outscraper-toronto-laundry",
          status: "Success",
          data: [[
            {
              place_id: "maps-toronto-1",
              name: "Toronto Coin Laundry",
              full_address: "123 Queen St W, Toronto, Ontario, Canada",
              city: "Toronto",
              state: "Ontario",
              country: "Canada",
              site: "https://torontocoinlaundry.example",
              phone: "+1 416-555-0100",
              type: "Laundromat",
            },
            {
              place_id: "maps-vancouver-1",
              name: "Vancouver Laundry Depot",
              full_address: "88 Granville St, Vancouver, British Columbia, Canada",
              city: "Vancouver",
              state: "British Columbia",
              country: "Canada",
              site: "https://vancouverlaundry.example",
              phone: "+1 604-555-0100",
              type: "Laundromat",
            },
          ]],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-toronto-1" },
        })
      }
      return new Response(JSON.stringify({ people: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json", "x-request-id": "apollo-empty" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "laundromats in toronto ontario under 10 employees owners only",
        limit: 20,
        location: "Toronto, Ontario",
        country: "Canada",
        buyerType: "Owner-led laundromats under 10 employees",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).not.toEqual(expect.arrayContaining([
      expect.stringContaining("powerquery/us-import/companies"),
    ]))
    const outscraperCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("google-maps-search")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(outscraperCall).toBeDefined()
    const url = new URL(String(outscraperCall?.[0]))
    expect(url.searchParams.get("region")).toBe("ca")
    expect(url.searchParams.get("query")).toContain("Toronto, Ontario")
    expect(url.searchParams.get("query")).toContain("Canada")
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Toronto Coin Laundry",
          city: "Toronto",
          state: "Ontario",
          country: "Canada",
        }),
      }),
    ])
    expect(JSON.stringify(body)).not.toContain("Vancouver Laundry Depot")
  })

  it("does not treat pending Outscraper jobs as completed empty searches", async () => {
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
      },
      fetch: vi.fn(async () => new Response(JSON.stringify({
        id: "outscraper-pending-1",
        status: "Pending",
      }), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      })),
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "HVAC distributors", limit: 5 }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(502)
    expect(body.error).toMatchObject({
      providerId: "outscraper",
      category: "provider_unavailable",
      retryable: true,
      requestId: "outscraper-pending-1",
    })
  })

  it("calls Apollo people search with documented query parameters and API-key header", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-2" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-2" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-apollo-docs",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
      }),
    }), context)

    expect(response.status).toBe(201)
    const apolloCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("mixed_people")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(apolloCall).toBeDefined()
    const url = new URL(String(apolloCall?.[0]))
    expect(url.origin + url.pathname).toBe("https://api.apollo.io/api/v1/mixed_people/api_search")
    expect(url.searchParams.getAll("q_organization_domains_list[]")).toEqual(["littlerockhvacsupply.example"])
    expect(url.searchParams.getAll("person_titles[]")).toEqual(expect.arrayContaining(["Purchasing Manager", "Procurement Manager"]))
    expect(url.searchParams.has("q_keywords")).toBe(false)
    expect(url.searchParams.get("page")).toBe("1")
    expect(url.searchParams.get("per_page")).toBe("5")
    expect(apolloCall?.[1]).toMatchObject({
      method: "POST",
      headers: expect.objectContaining({
        "Accept": "application/json",
        "x-api-key": "apollo_secret",
      }),
    })
    expect(apolloCall?.[1]?.body).toBeUndefined()
  })

  it("returns discovered companies without optional enrichment in discovery-only mode", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-discovery-only" },
        })
      }
      return new Response("optional provider must not run during discovery-only search", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
        LEAD_INTELLIGENCE_PROVIDER: "openai",
        OPENAI_API_KEY: "openai_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors",
        country: "United States",
        limit: 5,
        detailLevel: "discovery",
      }),
    }), context)
    const body = await readJson(response)
    const results = body.results as Array<Record<string, unknown>>

    expect(response.status).toBe(201)
    expect(results).toHaveLength(1)
    expect(results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Little Rock HVAC Supply" }),
        intelligence: expect.objectContaining({
          fitSummary: expect.any(String),
        }),
      }),
    ])
    expect(results[0]).not.toHaveProperty("contact")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("google-maps-search")
  })

  it("optionally enriches an Apollo person result to retrieve a work email before ZeroBounce verification", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-apollo-enrich" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({
          people: [{
            id: "apollo-person-enrich-1",
            name: "Morgan Chen",
            title: "Procurement Manager",
            linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
            organization: {
              primary_domain: "littlerockhvacsupply.example",
            },
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-search-enrich" },
        })
      }
      if (url.includes("people/match")) {
        return new Response(JSON.stringify({
          person: {
            id: "apollo-person-enrich-1",
            name: "Morgan Chen",
            title: "Procurement Manager",
            email: "morgan.chen@littlerockhvacsupply.example",
            email_status: "verified",
            linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
          },
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-match-enrich" },
        })
      }
      if (url.includes("zerobounce.net/v2/validate")) {
        return new Response(JSON.stringify({
          status: "valid",
          address: "morgan.chen@littlerockhvacsupply.example",
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "zb-apollo-enrich" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        APOLLO_ENABLE_PERSON_ENRICHMENT: "true",
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 5,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual(expect.arrayContaining([
      expect.stringContaining("mixed_people/api_search"),
      expect.stringContaining("people/match"),
      expect.stringContaining("zerobounce.net/v2/validate"),
    ]))
    expect(body.results).toEqual([
      expect.objectContaining({
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          email: "morgan.chen@littlerockhvacsupply.example",
          verificationStatus: "verified",
        }),
      }),
    ])
    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)
    expect(usageBody.summary).toMatchObject({
      totalCallCount: 4,
      newCallCount: 4,
    })
  })

  it("returns a clear missing-config error when the requested search provider has no key", async () => {
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "industrial bearing distributors in Ohio",
      }),
    }), createSearchLeadsServerContext({
      env: { LEAD_SEARCH_PROVIDER: "outscraper" },
    }))
    const body = await readJson(response)

    expect(response.status).toBe(409)
    expect(body.error).toMatchObject({
      category: "missing_config",
      providerId: "outscraper",
      retryable: false,
    })
  })

  it("imports CSV rows through the same company/contact dedupe and lead scoring path", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({
      repository,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,phone,country,city,state,source",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,+1 501-555-0100,United States,Little Rock,Arkansas,CSV",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,+1 501-555-0100,United States,Little Rock,Arkansas,CSV",
      ].join("\n"),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.import).toMatchObject({
      importedCount: 1,
      duplicateCount: 1,
      errorCount: 0,
    })

    const leadsResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads"), context)
    const leadsBody = await readJson(leadsResponse)

    expect(leadsBody.leads).toHaveLength(1)
    expect(leadsBody.leads).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Little Rock HVAC Supply" }),
        contact: expect.objectContaining({ fullName: "Morgan Chen" }),
        stage: "new",
      }),
    ])
  })

  it("verifies one lead through the configured email verifier and records stage history", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      status: "valid",
      sub_status: "",
      address: "morgan.chen@littlerockhvacsupply.example",
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": "verify-request-1" },
    }))
    const context = createSearchLeadsServerContext({
      env: {
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const importResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,country,city,state",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,United States,Little Rock,Arkansas",
      ].join("\n"),
    }), context)
    const importBody = await readJson(importResponse)
    const leadId = ((importBody.leads as Array<{ id: string }>)[0]).id

    const verifyResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/verify`, {
      method: "POST",
      headers: { "Idempotency-Key": "verify-lead-1" },
    }), context)
    const verifyBody = await readJson(verifyResponse)

    expect(verifyResponse.status).toBe(200)
    expect(verifyBody.verification).toMatchObject({
      providerId: "zerobounce",
      channel: "email",
      status: "verified",
    })
    expect(JSON.stringify(verifyBody)).not.toContain("zerobounce_secret")

    const stageResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: "qualified", reason: "Verified procurement contact" }),
    }), context)
    const stageBody = await readJson(stageResponse)

    expect(stageResponse.status).toBe(200)
    expect(stageBody.lead).toMatchObject({ id: leadId, stage: "qualified" })
    expect(stageBody.history).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fromStage: "new",
        toStage: "qualified",
        reason: "Verified procurement contact",
      }),
    ]))
  })

  it("treats ZeroBounce 2xx error payloads as provider failures", async () => {
    const context = createSearchLeadsServerContext({
      env: {
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: vi.fn(async () => new Response(JSON.stringify({
        error: "Invalid API key or disabled account.",
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })),
      now: () => "2026-07-22T08:00:00.000Z",
    })
    const importResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,country,city,state",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,United States,Little Rock,Arkansas",
      ].join("\n"),
    }), context)
    const importBody = await readJson(importResponse)
    const leadId = ((importBody.leads as Array<{ id: string }>)[0]).id

    const verifyResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/verify`, {
      method: "POST",
    }), context)
    const verifyBody = await readJson(verifyResponse)

    expect(verifyResponse.status).toBe(401)
    expect(verifyBody.error).toMatchObject({
      providerId: "zerobounce",
      category: "authentication_failed",
      retryable: false,
    })
  })
})
