// @vitest-environment node

import { describe, expect, it } from "vitest"

import {
  createInMemorySearchLeadsRepository,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  leadScopeForActor,
  type SearchLeadsRepository,
} from "./search-leads-api"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

// Seed one company + one lead owned (created) by `userId` into an in-memory repo.
async function seedLead(repository: SearchLeadsRepository, userId: string, name: string) {
  const { company } = await repository.upsertCompany({
    name,
    normalizedName: name.toLowerCase(),
    sourceIds: [`source-${userId}`],
  })
  await repository.upsertLead({
    companyId: company.id,
    stage: "new",
    sourceIds: [`source-${userId}`],
    evidenceIds: [],
    scores: { credibility: 50, maturity: 20, priority: 40, reasons: [] },
    verificationStatus: "unknown",
    createdByUserId: userId,
  })
  return company.id
}

async function listLeadCompanyNames(repository: SearchLeadsRepository, actor: {
  tenantId: string
  userId: string
  role: "admin" | "sales" | "viewer"
}) {
  const context = createSearchLeadsServerContext({ actor, repository })
  const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", { method: "GET" }), context)
  const body = (await response.json()) as { ok: boolean; leads: Array<{ company: { name: string } }> }
  expect(body.ok).toBe(true)
  return body.leads.map((lead) => lead.company.name).sort()
}

describe("lead ownership scope", () => {
  it("maps actor role to a scope: admins unrestricted, others self-scoped", () => {
    expect(leadScopeForActor({ tenantId: "t", userId: "u", role: "admin" })).toBeNull()
    expect(leadScopeForActor({ tenantId: "t", userId: "u", role: "sales" })).toEqual({ userId: "u" })
    expect(leadScopeForActor({ tenantId: "t", userId: "u", role: "viewer" })).toEqual({ userId: "u" })
  })

  it("lets an admin see every lead in the tenant pool", async () => {
    const repository = createInMemorySearchLeadsRepository()
    await seedLead(repository, "sales-a", "Alpha GmbH")
    await seedLead(repository, "sales-b", "Bravo Ltd")

    const names = await listLeadCompanyNames(repository, { tenantId: "t", userId: "admin", role: "admin" })
    expect(names).toEqual(["Alpha GmbH", "Bravo Ltd"])
  })

  it("restricts a sales rep to leads they created", async () => {
    const repository = createInMemorySearchLeadsRepository()
    await seedLead(repository, "sales-a", "Alpha GmbH")
    await seedLead(repository, "sales-b", "Bravo Ltd")

    const names = await listLeadCompanyNames(repository, { tenantId: "t", userId: "sales-a", role: "sales" })
    expect(names).toEqual(["Alpha GmbH"])
  })

  it("scopes the pool summary counts to the sales rep's own leads", async () => {
    const repository = createInMemorySearchLeadsRepository()
    await seedLead(repository, "sales-a", "Alpha GmbH")
    await seedLead(repository, "sales-b", "Bravo Ltd")

    const context = createSearchLeadsServerContext({
      actor: { tenantId: "t", userId: "sales-a", role: "sales" },
      repository,
    })
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads", { method: "GET" }), context)
    const body = (await response.json()) as { summary: { leadCount: number; companyCount: number } }
    expect(body.summary.leadCount).toBe(1)
    expect(body.summary.companyCount).toBe(1)
  })
})
