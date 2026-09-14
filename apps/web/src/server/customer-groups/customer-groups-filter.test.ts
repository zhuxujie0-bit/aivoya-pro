// @vitest-environment node

import { describe, expect, it } from "vitest"

import {
  createInMemorySearchLeadsRepository,
  type LeadPageQuery,
  type SearchLeadsRepository,
} from "../search-leads-api"

async function seedLead(repository: SearchLeadsRepository, name: string): Promise<string> {
  const { company } = await repository.upsertCompany({
    name,
    normalizedName: name.toLowerCase(),
    sourceIds: ["source-test"],
  })
  const { lead } = await repository.upsertLead({
    companyId: company.id,
    stage: "new",
    sourceIds: ["source-test"],
    evidenceIds: [],
    scores: { credibility: 50, maturity: 20, priority: 40, reasons: [] },
    verificationStatus: "unknown",
    createdByUserId: "sales-a",
  })
  return lead.id
}

function query(group?: string): LeadPageQuery {
  return {
    page: 1,
    pageSize: 50,
    q: "",
    tab: "pool",
    view: "square",
    group,
    countries: [],
    stages: [],
    sources: [],
    verifications: [],
    scoreBand: "all",
    sort: "priority",
    dir: "desc",
  }
}

describe("customer group lead filter", () => {
  it("restricts the lead list to the owner's group members", async () => {
    // Group membership is read live from the seed, so we can seed leads first, then fill it in.
    const groupLeadIds: string[] = []
    const repository = createInMemorySearchLeadsRepository({
      groups: [{ id: "group-1", userId: "sales-a", leadIds: groupLeadIds }],
    })
    const alpha = await seedLead(repository, "Alpha GmbH")
    await seedLead(repository, "Bravo Ltd")
    groupLeadIds.push(alpha)

    const all = await repository.listLeadPage(query(), "sales-a")
    expect(all.leads.map((lead) => lead.company.name).sort()).toEqual(["Alpha GmbH", "Bravo Ltd"])

    const grouped = await repository.listLeadPage(query("group-1"), "sales-a")
    expect(grouped.leads.map((lead) => lead.company.name)).toEqual(["Alpha GmbH"])
  })

  it("returns nothing for a group owned by another user (no leak)", async () => {
    const groupLeadIds: string[] = []
    const repository = createInMemorySearchLeadsRepository({
      groups: [{ id: "group-1", userId: "sales-a", leadIds: groupLeadIds }],
    })
    const alpha = await seedLead(repository, "Alpha GmbH")
    groupLeadIds.push(alpha)

    // sales-b asks for sales-a's group id — must see zero rows, not Alpha.
    const leaked = await repository.listLeadPage(query("group-1"), "sales-b")
    expect(leaked.leads).toHaveLength(0)
  })
})
