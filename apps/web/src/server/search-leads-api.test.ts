import { describe, expect, it, vi } from "vitest"

import {
  createInMemorySearchLeadsRepository,
  createInMemorySearchLeadsRepositoryFactory,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  ManualCustomerIdentityAmbiguityError,
  parseSearchJobInputResult,
  parseLeadPageQuery,
} from "./search-leads-api"
import type { SaveManualCustomerInput, SearchLeadsFetch, SearchLeadsServerEnv } from "./search-leads-api"
import { createInMemoryImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-repository"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

describe("lead page query parser", () => {
  it("parses repeated full-pool filters and server pagination", () => {
    const result = parseLeadPageQuery(new URL("https://aivoya.test/api/v1/leads/page?page=3&pageSize=100&q=tire&tab=pool&country=US&country=Germany&source=搜索&source=海外线索&verify=phone&verify=customs&scoreBand=high&sort=company&dir=asc"))
    expect(result).toEqual({
      ok: true,
      value: {
        page: 3, pageSize: 100, q: "tire", tab: "pool", view: "mine", relation: undefined,
        countries: ["US", "Germany"], stages: [], sources: ["搜索", "海外线索"],
        verifications: ["phone", "customs"], scoreBand: "high", sort: "company", dir: "asc",
      },
    })
  })

  it("rejects unsafe page sizes and invalid filter enums", () => {
    expect(parseLeadPageQuery(new URL("https://aivoya.test/api/v1/leads/page?pageSize=1500")).ok).toBe(false)
    expect(parseLeadPageQuery(new URL("https://aivoya.test/api/v1/leads/page?sort=unknown")).ok).toBe(false)
    expect(parseLeadPageQuery(new URL("https://aivoya.test/api/v1/leads/page?verify=bad")).ok).toBe(false)
  })
})

describe("search job input parser", () => {
  it("preserves all countries and structured procurement constraints from the browser", () => {
    const result = parseSearchJobInputResult({
      query: "帮我找德国和法国的座椅系统制造商",
      country: "Germany",
      countries: ["Germany", "France"],
      buyerType: "Purchasing / Procurement",
      icp: {
        industryKeywords: ["座椅系统制造商"],
        countries: ["Germany", "France"],
        personTitles: ["Purchasing Manager"],
        annualPurchaseMin: { amount: 5_000_000, currency: "EUR" },
      },
    })

    expect(result).toEqual({
      ok: true,
      input: expect.objectContaining({
        country: "Germany",
        countries: ["Germany", "France"],
        buyerType: "Purchasing / Procurement",
        icp: expect.objectContaining({
          countries: ["Germany", "France"],
          personTitles: ["Purchasing Manager"],
          annualPurchaseMin: { amount: 5_000_000, currency: "EUR" },
        }),
      }),
    })
  })
})

describe("lead square relationships", () => {
  const now = "2026-09-03T13:00:00.000Z"

  async function seedUnrelatedLead(repository: ReturnType<typeof createInMemorySearchLeadsRepository>) {
    const company = await repository.upsertCompany({
      name: "Square Buyer GmbH",
      normalizedName: "square buyer gmbh",
      country: "Germany",
      sourceIds: ["source-square"],
    })
    return repository.upsertLead({
      companyId: company.company.id,
      stage: "new",
      sourceIds: ["source-square"],
      evidenceIds: [],
      scores: { credibility: 72, maturity: 66, priority: 81, reasons: ["Buyer fit"] },
      verificationStatus: "unknown",
      squareStatus: "LISTED",
    })
  }

  it("keeps the first discoverer immutable and activates SEARCHED for a later cached searcher", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const provider = {
      env: { COMPANY_DISCOVERY_PROVIDER: "outscraper", LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "configured" },
      fetch: vi.fn(async () => new Response(JSON.stringify(outscraperResponse()), { status: 200, headers: { "Content-Type": "application/json" } })),
    }
    const actorA = createSearchLeadsServerContext({ actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" }, repository, ...provider })
    const actorB = createSearchLeadsServerContext({ actor: { tenantId: "tenant-a", userId: "sales-b", role: "sales" }, repository, ...provider })
    const search = (key: string, context: typeof actorA) => handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ query: "HVAC distributors", limit: 2, detailLevel: "discovery" }),
    }), context)

    const first = await readJson(await search("search-a", actorA))
    const second = await readJson(await search("search-b", actorB))
    expect(first.error).toBeUndefined()
    expect(first).toMatchObject({ ok: true })
    const leadId = ((first.results as Array<{ lead: { id: string } }>)[0]).lead.id
    const detail = await repository.getLead(leadId, "sales-b")

    expect((second.job as { cacheState: string }).cacheState).toBe("search_cache_hit")
    expect(detail?.createdByUserId).toBe("sales-a")
    expect(detail?.myRelations).toEqual(expect.arrayContaining([expect.objectContaining({ relationType: "SEARCHED", status: "ACTIVE" })]))
  })

  it("enforces one claimant, idempotent claim/release, view filters, and LISTED return", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    const actorA = createSearchLeadsServerContext({ actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" }, repository, now: () => now })
    const actorB = createSearchLeadsServerContext({ actor: { tenantId: "tenant-a", userId: "sales-b", role: "sales" }, repository, now: () => now })
    const mutate = (action: "claim" | "release", context: typeof actorA, key?: string) => handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/${action}`, {
      method: "POST",
      headers: key ? { "Idempotency-Key": key } : undefined,
    }), context)

    expect((await mutate("claim", actorA)).status).toBe(400)
    expect(await readJson(await mutate("claim", actorA, "claim-a"))).toMatchObject({ outcome: "CLAIMED", claimState: "ALREADY_IN_MY_LEADS" })
    expect(await readJson(await mutate("claim", actorA, "claim-a"))).toMatchObject({ outcome: "ALREADY_IN_MY_LEADS" })
    const conflict = await mutate("claim", actorB, "claim-b")
    expect(conflict.status).toBe(409)
    expect(await readJson(conflict)).toMatchObject({ error: { code: "LEAD_ALREADY_CLAIMED" } })

    const mineBefore = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/page?view=mine&relation=claimed"), actorA))
    expect(mineBefore.leads).toHaveLength(1)
    expect(await readJson(await mutate("release", actorA, "release-a"))).toMatchObject({ outcome: "RELEASED", squareStatus: "LISTED" })
    expect(await readJson(await mutate("release", actorA, "release-a"))).toMatchObject({ outcome: "ALREADY_RELEASED" })
    const mineAfter = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/page?view=mine"), actorA))
    const squareAfter = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/page?view=square"), actorA))
    expect(mineAfter.leads).toHaveLength(0)
    expect(squareAfter.leads).toEqual(expect.arrayContaining([expect.objectContaining({ id: lead.id, squareStatus: "LISTED", claimState: "AVAILABLE" })]))

    await repository.activateLeadRelation(lead.id, "sales-a", "SEARCHED", now)
    const searched = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/page?view=mine&relation=searched"), actorA))
    const imported = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/page?view=mine&relation=imported"), actorA))
    expect(searched.leads).toHaveLength(1)
    expect(imported.leads).toHaveLength(0)
  })

  it("returns LEAD_NOT_FOUND across tenant repositories", async () => {
    const factory = createInMemorySearchLeadsRepositoryFactory()
    const tenantARepository = factory.forTenant("tenant-a")
    const { lead } = await seedUnrelatedLead(tenantARepository as ReturnType<typeof createInMemorySearchLeadsRepository>)
    const tenantB = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-b", userId: "sales-b", role: "sales" },
      repository: factory.forTenant("tenant-b"),
    })
    const response = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}`), tenantB)
    expect(response.status).toBe(404)
    expect(await readJson(response)).toMatchObject({ error: { code: "LEAD_NOT_FOUND" } })
  })

  it("persists enriched contacts and returns real key-contact fields", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
      repository,
      env: { LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "configured" },
      fetch: vi.fn(async () => new Response(JSON.stringify(apolloResponse("Square Buyer GmbH")), { status: 200, headers: { "Content-Type": "application/json" } })),
      now: () => now,
    })

    const response = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST" }), context)
    const body = await readJson(response)
    expect(response.status).toBe(200)
    expect(body.contacts).toEqual(expect.arrayContaining([expect.objectContaining({
      fullName: "Morgan Chen",
      title: "Procurement Manager",
      email: "morgan.chen@littlerockhvacsupply.example",
      verificationStatus: "verified",
      enrichedAt: now,
    })]))
    const detail = await repository.getLead(lead.id, "sales-a")
    expect(detail?.contacts?.[0]).toMatchObject({ fullName: "Morgan Chen", title: "Procurement Manager" })
  })

  it("corrects a mistyped contact email and drops the verified badge with it", async () => {
    // 之前填错一个字母只能重建线索：公司、评分、证据、认领关系全部重来。
    // 固件里的公司名要和线索上的一致：main 新加的「补全时保住已核实的公司事实」
    // 会在供应商给的公司名对不上时拒绝挂载联系人，那样这条线索根本没有联系人可改。
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
      repository,
      env: { LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "configured" },
      fetch: vi.fn(async () => new Response(JSON.stringify(apolloResponse("Square Buyer GmbH")), { status: 200, headers: { "Content-Type": "application/json" } })),
      now: () => now,
    })
    await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST" }), context)

    const response = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contact`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "Morgan.Chen@Corrected.example" }),
    }), context)

    expect(response.status).toBe(200)
    const body = await readJson(response)
    expect(body.contact).toMatchObject({ email: "morgan.chen@corrected.example" })
    // 旧地址验过不代表新地址收得到；沿用徽章会让人以为这封一定送得达。
    expect(body.contact.verificationStatus).toBe("unknown")
    expect(body.lead.verificationStatus).toBe("unknown")
  })

  it("refuses a value that is not an email rather than storing it", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
      repository,
      env: { LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "configured" },
      fetch: vi.fn(async () => new Response(JSON.stringify(apolloResponse("Square Buyer GmbH")), { status: 200, headers: { "Content-Type": "application/json" } })),
      now: () => now,
    })
    await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST" }), context)

    const response = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contact`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "morgan.chen" }),
    }), context)

    expect(response.status).toBe(400)
    const detail = await repository.getLead(lead.id, "sales-a")
    expect(detail?.contacts?.[0]?.email).toBe("morgan.chen@littlerockhvacsupply.example")
  })

  it("returns fresh persisted contacts without calling the provider or recording usage again", async () => {
    let now = "2026-09-15T00:00:00.000Z"
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify(apolloResponse("Square Buyer GmbH")), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-contact-fresh", userId: "sales-contact-fresh", role: "sales" },
      repository,
      env: { LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => now,
    })

    const first = await readJson(await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST", body: "{}" }), context))
    now = "2026-09-16T00:00:00.000Z"
    const second = await readJson(await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST", body: "{}" }), context))

    expect(first.skipped).toBe(false)
    expect(second).toMatchObject({ skipped: true, charged: false, totalContacts: 1 })
    expect(second.contacts).toEqual(expect.arrayContaining([expect.objectContaining({ fullName: "Morgan Chen", enrichedAt: "2026-09-15T00:00:00.000Z" })]))
    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(await repository.listUsage()).toHaveLength(1)
  })

  it("purchases contacts again after the freshness window and when force is requested", async () => {
    let now = "2026-09-15T00:00:00.000Z"
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify(apolloResponse("Square Buyer GmbH")), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-contact-force", userId: "sales-contact-force", role: "sales" },
      repository,
      env: { LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => now,
    })
    const refresh = (body = "{}") => handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST", body }), context)

    await refresh()
    now = "2026-09-23T00:00:00.000Z"
    const outsideWindow = await readJson(await refresh())
    const forced = await readJson(await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST", body: JSON.stringify({ force: true }) }), context))

    expect(outsideWindow).toMatchObject({ skipped: false, charged: true })
    expect(forced).toMatchObject({ skipped: false, charged: true })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(await repository.listUsage()).toHaveLength(3)
  })

  it("coalesces simultaneous contact refreshes in one process", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const { lead } = await seedUnrelatedLead(repository)
    let resolveProvider: (() => void) | undefined
    const providerStarted = new Promise<void>((resolve) => { resolveProvider = resolve })
    const fetchSpy = vi.fn(async () => {
      resolveProvider?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
      return new Response(JSON.stringify(apolloResponse("Square Buyer GmbH")), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-contact-race", userId: "sales-contact-race", role: "sales" },
      repository,
      env: { LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => "2026-09-15T00:00:00.000Z",
    })
    const request = () => handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${lead.id}/contacts/refresh`, { method: "POST", body: "{}" }), context)
    const first = request()
    await providerStarted
    const second = request()
    await Promise.all([first, second])

    expect(fetchSpy).toHaveBeenCalledOnce()
    expect((await repository.listUsage())).toHaveLength(1)
  })
})

async function readJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>
}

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

function apolloResponse(companyName = "Little Rock HVAC Supply") {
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
        name: companyName,
        primary_domain: "littlerockhvacsupply.example",
        website_url: "https://littlerockhvacsupply.example",
        linkedin_url: "https://www.linkedin.com/company/little-rock-hvac-supply",
        facebook_url: "https://www.facebook.com/littlerockhvacsupply",
        twitter_url: "https://twitter.com/lrhvacsupply",
        industry: "Wholesale HVAC distribution",
        estimated_num_employees: 120,
        annual_revenue_printed: "25M",
        founded_year: 1998,
        short_description: `${companyName} is a wholesale distributor of HVAC equipment and air conditioning components serving contractors across the central United States.`,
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

  it("normalizes a structured manual customer bare domain before persistence", async () => {
    const { context, saveManualCustomer } = contextWithManualSave()
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: { name: "Northwind", website: "northwind.example/catalog" },
        contact: { fullName: "Jan Becker" },
      }),
    }), context)

    expect(response.status).toBe(201)
    expect(saveManualCustomer).toHaveBeenCalledWith(expect.objectContaining({
      customer: expect.objectContaining({
        company: expect.objectContaining({ website: "https://northwind.example/catalog" }),
      }),
    }))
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
  it("chains explicit ImportYeti discovery (COMPANY_DISCOVERY_PROVIDER=importyeti) through Outscraper verification, Apollo contacts, ZeroBounce email verification, and outreach intelligence", async () => {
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
        return new Response(JSON.stringify(apolloResponse("Great Lakes HVAC Supply")), {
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
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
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
          tradeStats: expect.objectContaining({
            shipments: 18,
            matchedShipments: 18,
          }),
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

    expect(usageBody.summary).toMatchObject({
      totalCallCount: 4,
      newCallCount: 4,
    })
  })

  it("uses ImportYeti company_link when key is a human-readable company name", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: {
        data: [{
          key: "Goodyear Tire & Rubber",
          company_link: "/company/goodyear-tire-rubber",
          company_country: "United States",
        }],
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
      },
      fetch: fetchSpy,
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "importyeti-company-link" },
      body: JSON.stringify({
        query: "tire distributor",
        limit: 3,
        country: "United States",
        detailLevel: "discovery",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results[0].company).toMatchObject({
      name: "Goodyear Tire & Rubber",
      importYetiSlug: "goodyear-tire-rubber",
    })
  })

  it("derives an ImportYeti slug from the display name instead of an internal key", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: {
        data: [{
          key: "12345",
          title: "Enercon Technologies",
          company_country: "United States",
        }],
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
      },
      fetch: fetchSpy,
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "importyeti-name-fallback" },
      body: JSON.stringify({
        query: "wind tower lifting equipment importers",
        limit: 3,
        country: "United States",
        detailLevel: "discovery",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results[0].company).toMatchObject({
      name: "Enercon Technologies",
      importYetiSlug: "enercon-technologies",
    })
  })

  it("prefers an explicit ImportYeti slug over a conflicting company link", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: {
        data: [{
          title: "Acme Imports",
          import_yeti_slug: "acme-imports-canonical",
          company_link: "/company/acme-imports-stale",
        }],
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
      },
      fetch: fetchSpy,
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "importyeti-explicit-slug" },
      body: JSON.stringify({
        query: "industrial importers",
        limit: 3,
        country: "United States",
        detailLevel: "discovery",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results[0].company).toMatchObject({
      name: "Acme Imports",
      importYetiSlug: "acme-imports-canonical",
    })
  })

  it("caps paid ImportYeti discovery at three companies", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: {
        data: [
          { key: "buyer-one", title: "Buyer One" },
          { key: "buyer-two", title: "Buyer Two" },
          { key: "buyer-three", title: "Buyer Three" },
          { key: "buyer-four", title: "Buyer Four" },
        ],
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.test/v1.0/powerquery/us-import/companies?page_size=99",
      },
      fetch: fetchSpy,
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "importyeti-three-company-cap" },
      body: JSON.stringify({
        query: "tire distributor",
        limit: 1000,
        country: "United States",
        detailLevel: "discovery",
      }),
    }), context)
    const body = await readJson(response)
    const importYetiUrl = new URL(String(fetchSpy.mock.calls[0]?.[0]))

    expect(response.status).toBe(201)
    expect(importYetiUrl.searchParams.get("page_size")).toBe("3")
    expect(body.results).toHaveLength(3)

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)
    expect(usageBody.summary).toMatchObject({ credits: 1 })
  })

  it("runs Apollo company discovery and Outscraper in parallel by default, merges + dedupes by domain, and does not call ImportYeti", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("mixed_companies/search")) {
        return new Response(JSON.stringify({
          organizations: [
            {
              id: "apollo-org-parallel-1",
              name: "Little Rock HVAC Supply",
              website_url: "https://littlerockhvacsupply.example",
              city: "Little Rock",
              state: "Arkansas",
              country: "United States",
              industry: "Wholesale HVAC distribution",
            },
            {
              id: "apollo-org-parallel-2",
              name: "Apollo Only Distribution",
              website_url: "https://apolloonlydistribution.example",
              city: "Little Rock",
              state: "Arkansas",
              country: "United States",
              industry: "Wholesale HVAC distribution",
            },
          ],
          pagination: { page: 1, total_pages: 1 },
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-companies-parallel-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-parallel-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({ people: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-people-parallel-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        // No COMPANY_DISCOVERY_PROVIDER: the default chain runs Apollo (mixed_companies) AND
        // Outscraper (google-maps-search) in PARALLEL and merges+dedupes by domain. The ImportYeti
        // key is set on purpose — the default chain must NOT call it (explicit override only).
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
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task3-parallel-default" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    const calledUrls = fetchSpy.mock.calls.map((call) => String(call[0]))
    expect(calledUrls).toEqual(expect.arrayContaining([
      expect.stringContaining("mixed_companies/search"),
      expect.stringContaining("google-maps-search"),
    ]))
    expect(calledUrls.some((url) => url.includes("powerquery/us-import/companies"))).toBe(false)

    const companyNames = (body.results as Array<{ company: { name: string } }>).map((result) => result.company.name)
    // Apollo and Outscraper both surfaced littlerockhvacsupply.example → deduped to a single company.
    expect(companyNames.filter((name) => name === "Little Rock HVAC Supply")).toHaveLength(1)
    expect(companyNames).toContain("Apollo Only Distribution")
  })

  it("backfills company website, domain, and social links from the Apollo organization when discovery has no website", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [{
            key: "great-lakes-hvac-supply",
            title: "Great Lakes HVAC Supply",
            company_address: "1200 Industrial Dr, Little Rock, Arkansas, United States",
            company_country: "United States",
            product_description: "HVAC equipment, condenser parts, air conditioning components",
            hs_code: "8415",
            total_shipments: 18,
            supplier_country: "China",
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-no-site-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({ data: [[]] }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-empty-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse("Great Lakes HVAC Supply")), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-org-backfill-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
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
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task3-apollo-org-backfill" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Great Lakes HVAC Supply",
          domain: "littlerockhvacsupply.example",
          website: "https://littlerockhvacsupply.example",
          socialLinks: expect.objectContaining({
            linkedin: "https://www.linkedin.com/company/little-rock-hvac-supply",
            facebook: "https://www.facebook.com/littlerockhvacsupply",
            twitter: "https://twitter.com/lrhvacsupply",
          }),
          employees: 120,
          revenue: "25M",
          industry: "Wholesale HVAC distribution",
          foundedYear: 1998,
        }),
      }),
    ])
  })

  it("derives the company domain from the contact email when no provider returns a website", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [{
            key: "great-lakes-hvac-supply",
            title: "Great Lakes HVAC Supply",
            company_address: "1200 Industrial Dr, Little Rock, Arkansas, United States",
            company_country: "United States",
            product_description: "HVAC equipment, condenser parts, air conditioning components",
            hs_code: "8415",
            total_shipments: 18,
            supplier_country: "China",
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-no-site-2" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({ data: [[]] }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-empty-2" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({
          people: [{
            id: "apollo-person-2",
            name: "Jamie Ortega",
            title: "Owner",
            email: "jamie.ortega@greatlakeshvac.example",
            email_status: "verified",
            organization: { id: "apollo-org-2", name: "Great Lakes HVAC Supply" },
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-email-only-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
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
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task3-email-domain-backfill" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Great Lakes HVAC Supply",
          domain: "greatlakeshvac.example",
          website: "https://greatlakeshvac.example",
        }),
      }),
    ])
  })

  it("captures Outscraper social links and requests the contacts enrichment only when enabled", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-empty-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({
          data: [[
            {
              place_id: "maps-social-1",
              name: "Portland Keyboard Wholesale",
              full_address: "500 SE Grand Ave, Portland, OR 97214, United States",
              city: "Portland",
              state: "Oregon",
              country: "United States",
              site: "https://portlandkeyboards.example",
              phone: "+1 503-555-0142",
              type: "Electronics wholesaler",
              rating: 4.5,
              reviews: 40,
              facebook: "https://www.facebook.com/portlandkeyboards",
              instagram: "https://www.instagram.com/portlandkeyboards",
              tiktok: "https://www.tiktok.com/@portlandkeyboards",
            },
          ]],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-social-1" },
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
        OUTSCRAPER_CONTACTS_ENRICHMENT: "true",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task3-outscraper-socials" },
      body: JSON.stringify({
        query: "commercial keyboard wholesalers in Portland",
        limit: 20,
        location: "Portland, Oregon",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    const mapsCall = fetchSpy.mock.calls.map((call) => String(call[0])).find((url) => url.includes("google-maps-search"))
    const mapsUrl = new URL(String(mapsCall))
    expect(mapsUrl.searchParams.get("enrichment")).toBe("domains_service")
    expect(mapsUrl.searchParams.get("fields")).toContain("instagram")
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Portland Keyboard Wholesale",
          website: "https://portlandkeyboards.example",
          socialLinks: expect.objectContaining({
            facebook: "https://www.facebook.com/portlandkeyboards",
            instagram: "https://www.instagram.com/portlandkeyboards",
            tiktok: "https://www.tiktok.com/@portlandkeyboards",
          }),
        }),
      }),
    ])
  })

  it("captures ImportYeti customs trade stats (shipments, products, HS codes, ports) from the real nested response shape", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        // Real ImportYeti powerquery shape: nested data.data with faceted [{key, doc_count}] lists.
        return new Response(JSON.stringify({
          data: {
            data: [{
              key: "Enercon Technologies",
              doc_count: 5,
              total_shipments: 719,
              teu: 8966.13,
              company_country: "United States",
              company_address: [{ key: "700 Industrial Way, Portland, Oregon", doc_count: 2 }],
              company_main_phone_number: "+1 207-657-6560",
              product_description: [
                { key: "Transport Lifting Devices", doc_count: 2 },
                { key: "Tower Sections", doc_count: 1 },
              ],
              hs_code: [{ key: "842890", doc_count: 2 }, { key: "732690", doc_count: 1 }],
              shipping_port: [{ key: "Qingdao", doc_count: 2 }, { key: "Tianjin", doc_count: 2 }],
              port_of_entry: [{ key: "Everett, Wa", doc_count: 2 }],
            }],
          },
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-trade-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({ data: [[]] }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-trade-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task3-importyeti-trade" },
      body: JSON.stringify({
        query: "wind tower lifting equipment importers",
        limit: 20,
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    const first = (body.results as Array<Record<string, unknown>>)[0]
    const company = first.company as Record<string, unknown>
    expect(company.name).toBe("Enercon Technologies")
    expect(company.phone).toBe("+1 207-657-6560")
    expect(company.tradeStats).toEqual(expect.objectContaining({
      shipments: 719,
      matchedShipments: 5,
      teu: 8966,
      products: ["Transport Lifting Devices", "Tower Sections"],
      hsCodes: ["842890", "732690"],
      originPorts: ["Qingdao", "Tianjin"],
      entryPorts: ["Everett, Wa"],
    }))
    expect(company.tradeCapturedAt).toBe("2026-07-22T08:00:00.000Z")
    // The trade evidence should surface the concrete customs facts.
    const evidence = first.evidence as Array<{ claim: string }>
    expect(evidence.some((e) => /719 total US import shipments/.test(e.claim))).toBe(true)
    expect(evidence.some((e) => /Qingdao/.test(e.claim))).toBe(true)
  })

  it("lazily fetches ImportYeti company-detail (last shipment date, trend, suppliers) only on demand", async () => {
    const profileRepository = createInMemoryImportYetiCompanyProfileRepositoryFactory().forTenant("default")
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/v1.0/company/enercon-technologies")) {
        return new Response(JSON.stringify({
          data: {
            title: "Enercon Technologies",
            total_shipments: 727,
            date_range: { start_date: "04/01/2015", end_date: "15/08/2026" },
            avg_teu_per_month: { "12m": 19.87, "12_24m": 38.54 },
            suppliers_table: [
              { supplier_name: "Suntak Technology Limited", supplier_address_country: "China", shipments_12m: 30, business_length: "6 years", is_new_supplier: false },
              { supplier_name: "Shenzhen New Vendor Co", supplier_address_country: "China", shipments_12m: 8, business_length: "4 months", is_new_supplier: true },
              { supplier_name: "Liebherr Monterrey", supplier_address_country: "Mexico", shipments_12m: 12, business_length: "9 years", is_new_supplier: false },
            ],
          },
        }), { status: 200, headers: { "Content-Type": "application/json", "x-request-id": "iy-detail-1" } })
      }
      return new Response("unexpected", { status: 500 })
    })
    const repository = createInMemorySearchLeadsRepository()
    const companyInput = {
      name: "Enercon Technologies",
      normalizedName: "enercon technologies",
      importYetiSlug: "enercon-technologies",
      domain: "enercon.example",
      sourceIds: ["source-trade"],
    }
    await repository.upsertCompany(companyInput)
    const context = createSearchLeadsServerContext({
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "importyeti_secret" },
      fetch: fetchSpy,
      now: () => "2026-09-15T00:00:00.000Z",
      repository,
      importYetiProfileRepository: profileRepository,
    })

    const response = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/enercon-technologies/trade-detail"),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.detail).toEqual(expect.objectContaining({
      slug: "enercon-technologies",
      capturedAt: "2026-09-15T00:00:00.000Z",
      lastShipmentDate: "2026-08-15",
      firstShipmentDate: "2015-01-04",
      activeYears: 11,
      monthsSinceLastShipment: 1,
      trend: "declining",
      totalShipments: 727,
      newSupplierSignal: true,
    }))
    // China suppliers ranked first; China share computed from 12m shipments (38 of 50 = 76%).
    const detail = body.detail as { suppliers: Array<{ name: string; country: string }>; chinaShipmentSharePct: number }
    expect(detail.suppliers[0].country).toBe("China")
    expect(detail.chinaShipmentSharePct).toBe(76)
    // The IYApiKey header must be sent to the detail endpoint.
    const detailCall = fetchSpy.mock.calls.find((c) => String(c[0]).includes("/v1.0/company/")) as unknown as Parameters<SearchLeadsFetch>
    expect((detailCall?.[1]?.headers as Record<string, string>)?.IYApiKey).toBe("importyeti_secret")
    expect(JSON.stringify(body)).not.toContain("importyeti_secret")
    expect((await repository.upsertCompany(companyInput)).company).toMatchObject({
      tradeStats: { shipments: 727 },
      tradeCapturedAt: "2026-09-15T00:00:00.000Z",
    })
    expect(await profileRepository.getBySlug("enercon-technologies")).toEqual(expect.objectContaining({
      slug: "enercon-technologies",
      fetchedAt: "2026-09-15T00:00:00.000Z",
      profileData: expect.objectContaining({
        date_range: { start_date: "04/01/2015", end_date: "15/08/2026" },
        avg_teu_per_month: { "12m": 19.87, "12_24m": 38.54 },
        suppliers_table: expect.arrayContaining([expect.objectContaining({ supplier_name: "Shenzhen New Vendor Co", is_new_supplier: true })]),
      }),
    }))
    expect(await repository.getCompanyTradeDetail("enercon-technologies")).toBeNull()
  })

  it("keeps the persistent detail indefinitely and never re-purchases without an explicit refresh", async () => {
    let now = "2026-09-15T00:00:00.000Z"
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: { title: "Tenant Trade Co", total_shipments: 10 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const makeContext = (tenantId: string) => createSearchLeadsServerContext({
      actor: { tenantId, userId: `${tenantId}-user`, role: "admin" },
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => now,
    })
    const tenantA = makeContext("tenant-cache-a")
    const tenantB = makeContext("tenant-cache-b")

    const first = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/tenant-cache-company/trade-detail"), tenantA))
    const cached = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/tenant-cache-company/trade-detail"), tenantA))
    await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/tenant-cache-company/trade-detail"), tenantB)

    expect(first.detail).toMatchObject({ capturedAt: "2026-09-15T00:00:00.000Z" })
    expect(cached.detail).toMatchObject({ capturedAt: "2026-09-15T00:00:00.000Z" })
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    now = "2026-09-16T00:00:01.000Z"
    await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/tenant-cache-company/trade-detail"), tenantA)
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    now = "2026-10-16T00:00:01.000Z"
    const durable = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/tenant-cache-company/trade-detail"), tenantA))
    expect(durable.detail).toMatchObject({ capturedAt: "2026-09-15T00:00:00.000Z" })
    expect(durable.cacheState).toBe("durable_hit")
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

it("resolves a discovered company to a canonical customs profile before loading detail", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === "/v1.0/company/search") {
        if (!url.searchParams.get("name")) {
          expect(url.searchParams.get("website")).toBe("samsung.com")
          return new Response(JSON.stringify({ requestCost: 0, data: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        }
        expect(url.searchParams.get("name")).toBe("Samsung Electronics")
        return new Response(JSON.stringify({
          requestCost: 0,
          data: [
            {
              title: "Samsung Electronics Chile",
              countryCode: "CL",
              type: "company",
              totalShipments: 900_000,
              key: "company/samsung-electronics-chile",
            },
            {
              title: "Samsung Electronics Home Appliance",
              countryCode: "US",
              type: "company",
              totalShipments: 41_497,
              key: "company/samsung-electronics-home-appliance",
            },
            {
              title: "Samsung Electronics America",
              countryCode: "US",
              type: "company",
              totalShipments: 604_889,
              key: "company/samsung-electronics-america",
            },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: { IMPORTYETI_API_KEY: "iy-test" },
      fetch: fetchSpy,
      now: () => "2026-09-01T12:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/resolve-trade-detail?name=Samsung%20Electronics&website=https%3A%2F%2Fsamsung.com&country=US"),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.slug).toBe("samsung-electronics-america")
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls.every(([input]) => new URL(String(input)).pathname === "/v1.0/company/search")).toBe(true)
  })

  it("does not load paid detail when the free company resolver has no safe match", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      requestCost: 0,
      data: [{
        title: "Samsung Heavy Industries",
        countryCode: "US",
        type: "company",
        totalShipments: 900_000,
        key: "company/samsung-heavy-industries",
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      env: { IMPORTYETI_API_KEY: "iy-test" },
      fetch: fetchSpy,
    })

    const response = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/resolve-trade-detail?name=Samsung%20Electronics"),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(404)
    expect((body.error as { category: string }).category).toBe("record_not_found")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("tolerates minor typos, spacing, and regional suffixes during company resolution", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === "/v1.0/company/search") {
        return new Response(JSON.stringify({
          requestCost: 0,
          data: [{
            title: "Lg Electronics U S A",
            type: "company",
            totalShipments: 302_426,
            key: "company/lg-electronics-u-s-a",
          }],
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: { IMPORTYETI_API_KEY: "iy-test" },
      fetch: fetchSpy,
    })

    const response = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/resolve-trade-detail?name=LG%20Electroncs"),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.slug).toBe("lg-electronics-u-s-a")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("persists a paid company detail for a cache-first restart and records only the paid miss", async () => {
    const actor = { tenantId: "tenant-durable", userId: "sales-durable", role: "sales" as const }
    const profileFactory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    const repository = createInMemorySearchLeadsRepository()
    const providerFetch = vi.fn(async () => new Response(JSON.stringify({
      data: {
        title: "Durable Supply",
        total_shipments: 7,
        future_provider_fact: { enabled: false },
      },
      requestCost: 1,
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const firstContext = createSearchLeadsServerContext({
      actor,
      repository,
      importYetiProfileRepository: profileFactory.forTenant(actor.tenantId),
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "test-only" },
      fetch: providerFetch,
      now: () => "2026-09-01T10:00:00.000Z",
    })

    const first = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/durable-supply/trade-detail"),
      firstContext,
    )
    const firstBody = await readJson(first)
    const noFetch = vi.fn(async () => {
      throw new Error("durable cache hit must not call ImportYeti")
    })
    const secondContext = createSearchLeadsServerContext({
      actor,
      repository,
      importYetiProfileRepository: profileFactory.forTenant(actor.tenantId),
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "test-only" },
      fetch: noFetch,
      now: () => "2026-09-01T10:01:00.000Z",
    })

    const second = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/durable-supply/trade-detail"),
      secondContext,
    )
    const secondBody = await readJson(second)
    const usage = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), secondContext))

    expect(first.status).toBe(200)
    expect(firstBody.cacheState).toBe("miss")
    expect(providerFetch).toHaveBeenCalledTimes(1)
    expect(second.status).toBe(200)
    expect(secondBody.cacheState).toBe("durable_hit")
    expect(noFetch).not.toHaveBeenCalled()
    expect((secondBody.detail as { profile: { additionalFields: Record<string, unknown> } }).profile.additionalFields.future_provider_fact).toEqual({ enabled: false })
    expect(usage.records).toEqual([
      expect.objectContaining({ operation: "trade_company_detail", credits: 1, status: "completed" }),
    ])
  })

  it("generates one OpenAI sales brief for a profile snapshot and reuses it after restart", async () => {
    const actor = { tenantId: "tenant-sales-brief", userId: "sales-brief", role: "sales" as const }
    const profileFactory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    const repository = createInMemorySearchLeadsRepository()
    const liveFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/v1.0/company/sales-brief-supply")) {
        return new Response(JSON.stringify({
          data: {
            title: "Sales Brief Supply",
            total_shipments: 88,
            suppliers_table: [{ supplier_name: "Supplier A", shipments_12m: 12 }],
          },
          requestCost: 1,
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      if (url.includes("/v1/responses")) {
        return new Response(JSON.stringify({
          output_text: JSON.stringify({
            buyerSummary: "这是一个持续进口的目标买家。",
            purchaseSignals: ["累计 88 票"],
            productFocus: ["工业零部件"],
            supplierInsights: ["供应商集中"],
            targetRoles: ["Procurement Director"],
            outreachAngle: "用样品与稳定交期切入。",
            nextSteps: ["补全采购负责人"],
            cautions: ["先验证规格"],
          }),
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      return new Response("unexpected", { status: 500 })
    })
    const firstContext = createSearchLeadsServerContext({
      actor,
      repository,
      importYetiProfileRepository: profileFactory.forTenant(actor.tenantId),
      env: {
        IMPORTYETI_API_KEY: "iy-test",
        OPENAI_API_KEY: "openai-test",
        OPENAI_MODEL: "gpt-sales-test",
      },
      fetch: liveFetch,
      now: () => "2026-09-01T10:00:00.000Z",
    })

    const first = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/sales-brief-supply/trade-detail"),
      firstContext,
    )
    const firstBody = await readJson(first)
    const noFetch = vi.fn(async () => { throw new Error("cached sales brief must not call any provider") })
    const secondContext = createSearchLeadsServerContext({
      actor,
      repository,
      importYetiProfileRepository: profileFactory.forTenant(actor.tenantId),
      env: { IMPORTYETI_API_KEY: "iy-test", OPENAI_API_KEY: "openai-test" },
      fetch: noFetch,
      now: () => "2026-09-01T10:01:00.000Z",
    })
    const second = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/sales-brief-supply/trade-detail"),
      secondContext,
    )
    const secondBody = await readJson(second)

    expect(first.status).toBe(200)
    expect(liveFetch).toHaveBeenCalledTimes(2)
    expect((firstBody.detail as { salesBrief: { source: string; buyerSummary: string } }).salesBrief).toMatchObject({
      source: "openai",
      buyerSummary: "这是一个持续进口的目标买家。",
    })
    expect(second.status).toBe(200)
    expect(secondBody.cacheState).toBe("durable_hit")
    expect((secondBody.detail as { salesBrief: { model: string } }).salesBrief.model).toBe("gpt-sales-test")
    expect(noFetch).not.toHaveBeenCalled()
  })

  it("single-flights misses and requires confirmation plus an idempotency key for replacement refreshes", async () => {
    const actor = { tenantId: "tenant-refresh", userId: "sales-refresh", role: "sales" as const }
    const profileRepository = createInMemoryImportYetiCompanyProfileRepositoryFactory().forTenant(actor.tenantId)
    const repository = createInMemorySearchLeadsRepository()
    let calls = 0
    const providerFetch = vi.fn(async () => {
      calls += 1
      if (calls === 3) return new Response(JSON.stringify({ error: "upstream failure" }), { status: 500 })
      return new Response(JSON.stringify({
        data: { title: "Refresh Supply", total_shipments: calls === 1 ? 1 : 2 },
        requestCost: 1,
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    const context = createSearchLeadsServerContext({
      actor,
      repository,
      importYetiProfileRepository: profileRepository,
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "test-only" },
      fetch: providerFetch,
      now: () => "2026-09-01T10:00:00.000Z",
    })
    const detailRequest = apiRequest("/api/v1/companies/refresh-supply/trade-detail")

    const [first, concurrent] = await Promise.all([
      handleSearchLeadsApiRequest(detailRequest, context),
      handleSearchLeadsApiRequest(detailRequest, context),
    ])

    expect(first.status).toBe(200)
    expect(concurrent.status).toBe(200)
    expect(providerFetch).toHaveBeenCalledTimes(1)

    const missingConfirmation = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/refresh-supply/trade-detail/refresh", { method: "POST", body: "{}" }),
      context,
    )
    expect(missingConfirmation.status).toBe(409)
    expect(providerFetch).toHaveBeenCalledTimes(1)

    const missingKey = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/refresh-supply/trade-detail/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmPaidRefresh: true }),
      }),
      context,
    )
    expect(missingKey.status).toBe(400)
    expect(providerFetch).toHaveBeenCalledTimes(1)

    const refreshRequest = () => apiRequest("/api/v1/companies/refresh-supply/trade-detail/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "refresh-supply-1" },
      body: JSON.stringify({ confirmPaidRefresh: true }),
    })
    const refreshed = await handleSearchLeadsApiRequest(refreshRequest(), context)
    const refreshedBody = await readJson(refreshed)
    const idempotencyHit = await handleSearchLeadsApiRequest(refreshRequest(), context)
    const idempotencyHitBody = await readJson(idempotencyHit)

    expect(refreshed.status).toBe(200)
    expect((refreshedBody.detail as { totalShipments: number }).totalShipments).toBe(2)
    expect(refreshedBody.cacheState).toBe("miss")
    expect(providerFetch).toHaveBeenCalledTimes(2)
    expect(idempotencyHit.status).toBe(200)
    expect(idempotencyHitBody.cacheState).toBe("idempotency_hit")
    expect(providerFetch).toHaveBeenCalledTimes(2)

    const failedRefresh = await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/refresh-supply/trade-detail/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "refresh-supply-2" },
      body: JSON.stringify({ confirmPaidRefresh: true }),
    }), context)
    const durableRead = await handleSearchLeadsApiRequest(detailRequest, context)
    const durableReadBody = await readJson(durableRead)

    expect(failedRefresh.status).toBe(500)
    expect(providerFetch).toHaveBeenCalledTimes(3)
    expect(durableRead.status).toBe(200)
    expect((durableReadBody.detail as { totalShipments: number }).totalShipments).toBe(2)
    expect(durableReadBody.cacheState).toBe("durable_hit")
    expect((await repository.listUsage()).filter((entry) => entry.operation === "trade_company_detail")).toHaveLength(2)
  })

  it("does not turn an empty successful ImportYeti data object into a trade detail", async () => {
    const context = createSearchLeadsServerContext({
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "importyeti_secret" },
      fetch: vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200 })),
      now: () => "2026-09-15T00:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/empty-importyeti-data/trade-detail"),
      context,
    )

    expect(response.status).toBe(404)
    expect((await readJson(response)).error).toEqual(expect.objectContaining({ category: "record_not_found" }))
  })

  it("reports used ImportYeti credits from the tenant ledger without polling the provider", async () => {
    const fetchSpy = vi.fn()
    const repository = createInMemorySearchLeadsRepository()
    await repository.appendUsage({
      id: "usage-importyeti-ledger",
      providerId: "importyeti",
      operation: "trade_company_detail",
      credits: 2.5,
      totalCallCount: 1,
      cachedCallCount: 0,
      newCallCount: 1,
      status: "completed",
      recordedAt: "2026-09-15T00:00:00.000Z",
    })
    const context = createSearchLeadsServerContext({
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "importyeti_secret" },
      fetch: fetchSpy,
      now: () => "2026-09-15T00:00:00.000Z",
      repository,
    })

    const refreshed = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/provider-credits?refresh=true"),
      context,
    )
    const refreshedBody = await readJson(refreshed)
    expect(refreshed.status).toBe(200)
    const credits = refreshedBody.credits as Record<string, { kind: string; used?: number } | null>
    expect(credits.importyeti).toEqual(expect.objectContaining({ kind: "usage", unit: "credits", used: 2.5 }))
    expect(credits.openai).toEqual(expect.objectContaining({ kind: "usage", unit: "credits", used: 0 }))

    const read = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-credits"), context)
    const readBody = await readJson(read)
    expect((readBody.credits as Record<string, { used: number }>).importyeti.used).toBe(2.5)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(readBody)).not.toContain("importyeti_secret")
  })

  it("returns a persisted detail without calling ImportYeti or recording usage", async () => {
    const repository = createInMemorySearchLeadsRepository()
    await repository.saveCompanyTradeDetail({
      slug: "persisted-trade-db-hit",
      capturedAt: "2025-01-15T00:00:00.000Z",
      firstShipmentDate: "2020-01-01",
      lastShipmentDate: "2026-08-15",
      trend: "steady",
      monthlyTeuRecent: 12,
      totalShipments: 88,
      suppliers: [{ name: "Stored Supplier", country: "China", shipments12m: 4, isNew: true }],
      newSupplierSignal: true,
    })
    const fetchSpy = vi.fn(async () => new Response("provider must not be called", { status: 500 }))
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-persisted", userId: "sales-persisted", role: "admin" },
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => "2026-09-16T00:00:00.000Z",
      repository,
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/persisted-trade-db-hit/trade-detail"), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.detail).toEqual(expect.objectContaining({
      firstShipmentDate: "2020-01-01",
      totalShipments: 88,
      suppliers: [{ name: "Stored Supplier", country: "China", shipments12m: 4, isNew: true }],
    }))
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await repository.listUsage()).toEqual([])
  })

  it("does not read another tenant's persisted trade detail", async () => {
    const factory = createInMemorySearchLeadsRepositoryFactory()
    const tenantARepository = factory.forTenant("tenant-trade-a")
    await tenantARepository.saveCompanyTradeDetail({
      slug: "same-trade-slug",
      capturedAt: "2026-09-15T00:00:00.000Z",
      totalShipments: 111,
    })
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: { total_shipments: 222 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const tenantB = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-trade-b", userId: "sales-trade-b", role: "admin" },
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => "2026-09-16T00:00:00.000Z",
      repository: factory.forTenant("tenant-trade-b"),
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/same-trade-slug/trade-detail"), tenantB)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.detail.totalShipments).toBe(222)
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it("forces a provider refresh and records the newly purchased result", async () => {
    let now = "2026-09-15T00:00:00.000Z"
    let shipments = 10
    const repository = createInMemorySearchLeadsRepository()
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: { total_shipments: shipments },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createSearchLeadsServerContext({
      actor: { tenantId: "tenant-trade-force", userId: "sales-trade-force", role: "admin" },
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "configured" },
      fetch: fetchSpy,
      now: () => now,
      repository,
    })

    await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/force-trade-slug/trade-detail"), context)
    shipments = 20
    now = "2026-09-15T00:01:00.000Z"
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/force-trade-slug/trade-detail/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "force-trade-refresh-1" },
      body: JSON.stringify({ confirmPaidRefresh: true }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.detail.totalShipments).toBe(20)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect((await repository.listUsage()).filter((entry) => entry.operation === "trade_company_detail")).toHaveLength(2)
  })

  it("reports tenant-scoped provider usage from the database and never polls a provider", async () => {
    const fetchSpy = vi.fn()
    const repository = createInMemorySearchLeadsRepository()
    await repository.appendUsage({ id: "usage-importyeti-1", providerId: "importyeti", operation: "trade_company_detail", credits: 2.5, totalCallCount: 1, cachedCallCount: 0, newCallCount: 1, status: "completed", recordedAt: "2026-09-14T00:00:00.000Z" })
    await repository.appendUsage({ id: "usage-apollo-1", providerId: "apollo", operation: "contact_enrichment", credits: 0.5, totalCallCount: 1, cachedCallCount: 0, newCallCount: 1, status: "completed", recordedAt: "2026-09-15T00:00:00.000Z" })
    await repository.appendUsage({ id: "usage-pdl-1", providerId: "peopledatalabs", operation: "person_search", credits: 1, totalCallCount: 1, cachedCallCount: 0, newCallCount: 1, status: "completed", recordedAt: "2026-09-15T00:01:00.000Z" })
    const context = createSearchLeadsServerContext({
      repository,
      fetch: fetchSpy,
      now: () => "2026-09-15T00:00:00.000Z",
    })

    const refreshed = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/provider-credits?refresh=true"),
      context,
    )
    const refreshedBody = await readJson(refreshed)
    expect(refreshed.status).toBe(200)
    const credits = refreshedBody.credits as Record<string, { kind: string; unit: string; value?: number; used?: number } | null>
    expect(credits.importyeti).toEqual(expect.objectContaining({ kind: "usage", unit: "credits", used: 2.5 }))
    expect(credits.apollo).toEqual(expect.objectContaining({ kind: "usage", unit: "credits", used: 1.5 }))
    expect(credits.openai).toEqual(expect.objectContaining({ kind: "usage", unit: "credits", used: 0 }))

    // A plain read returns the same database aggregate; refresh=true remains read-only.
    const read = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-credits"), context)
    const readBody = await readJson(read)
    expect((readBody.credits as Record<string, { used: number }>).importyeti.used).toBe(2.5)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("enriches company social links on demand via Outscraper, records the credit, and persists them", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("emails-and-contacts")) {
        return new Response(JSON.stringify({
          status: "Success",
          data: [{
            query: "moundcitytire.com",
            socials: {
              facebook: "https://www.facebook.com/moundcitytire",
              instagram: "https://instagram.com/moundcitytire",
              linkedin: "https://www.linkedin.com/company/mound-city-tire",
              twitter: "",
            },
          }],
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      }
      return new Response("unexpected", { status: 500 })
    })
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({
      env: { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "outscraper_secret" },
      repository,
      fetch: fetchSpy,
      now: () => "2026-09-15T00:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/social-enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "moundcitytire.com", name: "City Tire & Auto Repair" }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.saved).toBe(true)
    expect(body.socials).toEqual({
      facebook: "https://www.facebook.com/moundcitytire",
      instagram: "https://instagram.com/moundcitytire",
      linkedin: "https://www.linkedin.com/company/mound-city-tire",
    })
    // The Outscraper call used the paid contacts endpoint with the api key.
    const enrichCall = fetchSpy.mock.calls.find((c) => String(c[0]).includes("emails-and-contacts"))
    expect((enrichCall?.[1]?.headers as Record<string, string>)?.["X-API-KEY"]).toBe("outscraper_secret")
    expect(JSON.stringify(body)).not.toContain("outscraper_secret")
    // The links were persisted onto the company.
    const usage = await repository.listUsage()
    expect(usage.some((u) => u.providerId === "outscraper" && u.operation === "social_enrichment")).toBe(true)
  })

  it("persists an empty social result and does not purchase it again before the retry time", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ data: [{ socials: {} }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const repository = createInMemorySearchLeadsRepository()
    const now = "2026-09-15T00:00:00.000Z"
    const context = createSearchLeadsServerContext({
      env: { OUTSCRAPER_API_KEY: "outscraper_secret" },
      repository,
      fetch: fetchSpy,
      now: () => now,
    })
    const enrich = (body: Record<string, unknown> = {}) => handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/social-enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "no-social.example", name: "No Social Co", ...body }),
    }), context)

    const first = await readJson(await enrich())
    expect(first).toMatchObject({ ok: true, saved: false, status: "no_match", charged: true, skipped: false })
    const stored = await repository.getCompanyByDomain("no-social.example")
    expect(stored).toMatchObject({
      socialEnrichmentStatus: "no_match",
      socialEnrichmentCheckedAt: now,
      socialEnrichmentRetryAt: "2026-10-15T00:00:00.000Z",
    })

    const second = await readJson(await enrich())
    expect(second).toMatchObject({ ok: true, status: "no_match", charged: false, skipped: true })
    expect(fetchSpy.mock.calls.filter((call) => String(call[0]).includes("emails-and-contacts"))).toHaveLength(1)
  })

  it("retries after the persisted retry time and lets an explicit retry bypass it", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ data: [{ socials: {} }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const repository = createInMemorySearchLeadsRepository()
    let now = "2026-09-15T00:00:00.000Z"
    const context = createSearchLeadsServerContext({
      env: { OUTSCRAPER_API_KEY: "outscraper_secret" },
      repository,
      fetch: fetchSpy,
      now: () => now,
    })
    const enrich = (body: Record<string, unknown> = {}) => handleSearchLeadsApiRequest(apiRequest("/api/v1/companies/social-enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "retry-social.example", ...body }),
    }), context)

    await enrich()
    const forced = await readJson(await enrich({ force: true }))
    expect(forced).toMatchObject({ status: "no_match", charged: true, skipped: false })
    expect(fetchSpy.mock.calls.filter((call) => String(call[0]).includes("emails-and-contacts"))).toHaveLength(2)

    now = "2026-10-16T00:00:00.000Z"
    const due = await readJson(await enrich())
    expect(due).toMatchObject({ status: "no_match", charged: true, skipped: false })
    expect(fetchSpy.mock.calls.filter((call) => String(call[0]).includes("emails-and-contacts"))).toHaveLength(3)
  })

  it("returns a validation error for company-detail when ImportYeti is not configured", async () => {
    const context = createSearchLeadsServerContext({
      env: { TRADE_DATA_PROVIDER: "importyeti" },
      fetch: vi.fn(async () => new Response("{}", { status: 200 })),
      now: () => "2026-09-15T00:00:00.000Z",
    })
    const response = await handleSearchLeadsApiRequest(
      apiRequest("/api/v1/companies/some-co/trade-detail"),
      context,
    )
    const body = await readJson(response)
    expect(body.ok).toBe(false)
    expect((body.error as { category: string }).category).toBe("missing_config")
  })

  it("falls back to Postgres-stored leads when every external provider errors (down / out of credits)", async () => {
    const repository = createInMemorySearchLeadsRepository()
    // Seed a lead already saved in our database.
    const company = await repository.upsertCompany({
      name: "Chicago Tire Wholesale", normalizedName: "chicago tire wholesale",
      domain: "chicagotire.example", website: "https://chicagotire.example",
      phone: "+1 312-555-0100", country: "United States", state: "Illinois", city: "Chicago",
      category: "tire wholesaler", sourceIds: [],
    })
    const contact = await repository.upsertContact({
      companyId: company.company.id, fullName: "Pat Buyer", title: "Purchasing Manager",
      email: "pat@chicagotire.example", verificationStatus: "verified", sourceIds: [],
    })
    await repository.upsertLead({
      companyId: company.company.id, contactId: contact.contact.id, stage: "verified",
      sourceIds: [], evidenceIds: [],
      scores: { credibility: 72, maturity: 61, priority: 78, reasons: ["数据库历史线索"] },
      verificationStatus: "verified",
    })

    // Every provider is down / out of credits (all HTTP fetches fail).
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "iy",
        LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "os",
        LEAD_ENRICHMENT_PROVIDER: "apollo", APOLLO_API_KEY: "ap",
      },
      repository,
      fetch: vi.fn(async () => new Response("out of credits", { status: 402 })),
      now: () => "2026-09-15T00:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "fallback-1" },
      body: JSON.stringify({ query: "tire wholesalers in Chicago", limit: 10, country: "United States" }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect((body.job as { cacheState: string }).cacheState).toBe("provider_fallback")
    expect(body.notice).toContain("数据库")
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Chicago Tire Wholesale" }),
        contact: expect.objectContaining({ fullName: "Pat Buyer" }),
      }),
    ])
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
        return new Response(JSON.stringify(apolloResponse("Great Lakes HVAC Supply")), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-llm" },
        })
      }
      if (url.includes("api.openai.com/v1/responses")) {
        return new Response(JSON.stringify({
          id: "resp_test_1",
          output_text: JSON.stringify({
            fitSummary: "OpenAI: HVAC 买家与工厂能力高度匹配。",
            companyOverview: "Little Rock HVAC Supply 是一家 HVAC 设备与空调配件批发商，服务美国中部的承包商。",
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
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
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
    // The English Apollo description is passed to the model so it can translate it.
    expect(JSON.stringify(openAiBody)).toContain("wholesale distributor of HVAC equipment")
    expect(body.results).toEqual([
      expect.objectContaining({
        intelligence: expect.objectContaining({
          fitSummary: "OpenAI: HVAC 买家与工厂能力高度匹配。",
          companyOverview: "Little Rock HVAC Supply 是一家 HVAC 设备与空调配件批发商，服务美国中部的承包商。",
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
        COMPANY_DISCOVERY_PROVIDER: "importyeti",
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

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)

    expect(usageResponse.status).toBe(200)
    expect(usageBody.summary).toMatchObject({
      totalCallCount: 2,
      newCallCount: 2,
    })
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

  it("falls back to People Data Labs for capped procurement contacts when Apollo has no usable email", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-pdl-fallback" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({
          people: [{
            id: "apollo-no-email-1",
            name: "Morgan Chen",
            title: "Procurement Manager",
            organization: { primary_domain: "littlerockhvacsupply.example" },
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-no-email" },
        })
      }
      if (url.includes("api.peopledatalabs.com/v5/person/search")) {
        return new Response(JSON.stringify({
          status: 200,
          data: [
            {
              id: "pdl-person-1",
              full_name: "Morgan Chen",
              job_title: "Procurement Manager",
              job_company_name: "Little Rock HVAC Supply",
              work_email: "morgan.chen@littlerockhvacsupply.example",
              phone_numbers: ["+1 501-555-0199"],
              linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
            },
            {
              id: "pdl-person-2",
              full_name: "Avery Stone",
              job_title: "Supply Chain Director",
              job_company_name: "Little Rock HVAC Supply",
              work_email: "avery.stone@littlerockhvacsupply.example",
              phone_numbers: ["+1 501-555-0188"],
              linkedin_url: "https://www.linkedin.com/in/avery-stone-supply-chain",
            },
            {
              id: "pdl-person-3",
              full_name: "Jamie Reed",
              job_title: "Owner",
              job_company_name: "Little Rock HVAC Supply",
              work_email: "jamie.reed@littlerockhvacsupply.example",
            },
            {
              id: "pdl-person-4",
              full_name: "Taylor Hart",
              job_title: "President",
              job_company_name: "Little Rock HVAC Supply",
              work_email: "taylor.hart@littlerockhvacsupply.example",
            },
          ],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "pdl-fallback-1" },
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
        PEOPLEDATALABS_API_KEY: "pdl_secret",
      } as SearchLeadsServerEnv,
      fetch: fetchSpy,
      now: () => "2026-08-18T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "pdl-fallback" },
      body: JSON.stringify({ query: "HVAC distributors", limit: 5, location: "Little Rock, Arkansas" }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(3)
    expect(body.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ contact: expect.objectContaining({ fullName: "Morgan Chen", email: "morgan.chen@littlerockhvacsupply.example" }) }),
      expect.objectContaining({ contact: expect.objectContaining({ fullName: "Avery Stone", email: "avery.stone@littlerockhvacsupply.example" }) }),
      expect.objectContaining({ contact: expect.objectContaining({ fullName: "Jamie Reed", email: "jamie.reed@littlerockhvacsupply.example" }) }),
    ]))
    const pdlCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("api.peopledatalabs.com/v5/person/search")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(pdlCall?.[1]).toMatchObject({
      method: "POST",
      headers: expect.objectContaining({ "X-Api-Key": "pdl_secret", "Content-Type": "application/json" }),
    })
    expect(JSON.parse(String(pdlCall?.[1]?.body))).toMatchObject({ size: 3, dataset: "email", titlecase: true })
    // PDL rejects minimum_should_match. A nested should-only bool requires a title match by default.
    const titleQuery = JSON.parse(String(pdlCall?.[1]?.body)).query.bool.must[1].bool
    expect(Object.keys(titleQuery)).toEqual(["should"])
    expect(titleQuery.should).toContainEqual({ match_phrase: { job_title: "procurement" } })
    expect(JSON.stringify(body)).not.toContain("pdl_secret")

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)
    expect(usageBody.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ providerId: "peopledatalabs", operation: "person_search", credits: 3 }),
    ]))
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

  it("parses RFC 4180 CSV, imports missing-email rows, and reports duplicates without double-counting", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({
      repository,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const csv = [
      "\uFEFFcompany,website,contact,email,title,phone,country,city,state,source",
      '"Little Rock HVAC Supply, Inc.",littlerockhvacsupply.example,"Morgan',
      'Chen",,Procurement Manager,+1 501-555-0100,United States,Little Rock,Arkansas,CSV',
    ].join("\r\n")
    const importOnce = () => handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: csv,
    }), context)
    const response = await importOnce()
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body).toMatchObject({ ok: true, imported: 1, skipped: 0, errors: [] })

    const duplicateResponse = await importOnce()
    expect(duplicateResponse.status).toBe(200)
    expect(await readJson(duplicateResponse)).toMatchObject({ ok: true, imported: 0, skipped: 1, errors: [] })

    const leadsResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads"), context)
    const leadsBody = await readJson(leadsResponse)

    expect(leadsBody.leads).toHaveLength(1)
    expect(leadsBody.leads).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Little Rock HVAC Supply, Inc.", website: "https://littlerockhvacsupply.example" }),
        contact: expect.objectContaining({ fullName: "Morgan Chen" }),
        stage: "new",
      }),
    ])
    expect((leadsBody.leads as Array<{ contact: { email?: string } }>)[0].contact.email).toBeUndefined()

    const pageBody = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/page?page=1&pageSize=20&tab=pool"), context))
    expect(pageBody.leads).toHaveLength(1)
  })

  it("uses an existing tenant email identity when a repeat import changes the company label", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ repository })
    const importCsv = (company: string) => handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: `company,contact,email\n${company},Morgan Chen,buyer@identity.example`,
    }), context)

    expect(await readJson(await importCsv("Identity Co"))).toMatchObject({ imported: 1, skipped: 0 })
    expect(await readJson(await importCsv("Identity Company Ltd"))).toMatchObject({ imported: 0, skipped: 1 })
    const listed = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads"), context))
    expect(listed.leads).toHaveLength(1)
  })

  it.each([
    ["javascript", "javascript:alert(1)"],
    ["ftp", "ftp://danger.example/private"],
    ["data", "data:text/html,<script>alert(1)</script>"],
  ])("drops a CSV website that uses the %s scheme instead of prefixing it with https", async (_scheme, website) => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ repository })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: `company,website,contact,email\nDanger Co,${website},Morgan Chen,morgan@danger.example`,
    }), context)

    // The row still imports — only the unusable value is left out. What must never happen
    // is storing it prefixed, which is what the old helper did.
    expect(await readJson(response)).toMatchObject({ imported: 1 })
    const leads = await repository.listLeads()
    expect(leads).toHaveLength(1)
    expect(leads[0]?.company.website).toBeUndefined()
  })

  it("still accepts a bare domain in a CSV row and stores it as https", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ repository })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: "company,website,contact,email\nBare Domain Co,bare-domain.example,Morgan Chen,morgan@bare-domain.example",
    }), context)

    expect(await readJson(response)).toMatchObject({ imported: 1 })
    const leads = await repository.listLeads()
    expect(leads[0]?.company.website).toBe("https://bare-domain.example")
  })

  it("returns the current three-channel verification result and records stage history", async () => {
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
    expect(importResponse.status).toBe(201)
    const importedLeads = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads"), context))
    const leadId = ((importedLeads.leads as Array<{ id: string }>)[0]).id

    const verifyResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/verify`, {
      method: "POST",
      headers: { "Idempotency-Key": "verify-lead-1" },
    }), context)
    const verifyBody = await readJson(verifyResponse)

    expect(verifyResponse.status).toBe(200)
    expect(verifyBody.verification).toEqual({ email: "unknown", phone: "unknown", reverseEvidence: "unknown" })
    expect(verifyBody.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: "email" }),
      expect.objectContaining({ channel: "reverse_evidence" }),
    ]))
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

  it("does not route three-channel verification through the retired ZeroBounce setting", async () => {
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
    expect(importResponse.status).toBe(201)
    const importedLeads = await readJson(await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads"), context))
    const leadId = ((importedLeads.leads as Array<{ id: string }>)[0]).id

    const verifyResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/verify`, {
      method: "POST",
    }), context)
    const verifyBody = await readJson(verifyResponse)

    expect(verifyResponse.status).toBe(200)
    expect(verifyBody.verification).toEqual({ email: "unknown", phone: "unknown", reverseEvidence: "unknown" })
    expect(verifyBody.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: "email", message: "Email verification provider is not configured." }),
    ]))
  })
})
