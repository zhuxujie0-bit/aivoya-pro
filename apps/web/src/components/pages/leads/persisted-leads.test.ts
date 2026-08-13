import { describe, expect, it } from "vitest"

import type { Lead } from "./leads-data"
import { mergePersistedLeads, upsertPersistedLead } from "./persisted-leads"

describe("persisted lead merging", () => {
  it("puts refreshed persisted rows before untouched demos and keeps each ID once", () => {
    const current = [lead("demo-1", "Demo one"), lead("server-1", "Stale server value"), lead("demo-2", "Demo two")]
    const incoming = [lead("server-1", "Fresh server value"), lead("server-2", "Another server value")]

    expect(mergePersistedLeads(current, incoming, new Set())).toEqual([
      lead("server-1", "Fresh server value"),
      lead("server-2", "Another server value"),
      lead("demo-1", "Demo one"),
      lead("demo-2", "Demo two"),
    ])
  })

  it("keeps a local successful mutation when the mount response is stale", () => {
    const current = [lead("server-1", "Saved locally"), lead("demo-1", "Demo one")]
    const incoming = [lead("server-1", "Stale mount value"), lead("server-2", "Other server value")]

    expect(mergePersistedLeads(current, incoming, new Set(["server-1"]))).toEqual([
      lead("server-1", "Saved locally"),
      lead("server-2", "Other server value"),
      lead("demo-1", "Demo one"),
    ])
  })

  it("upserts saved rows first without mutating either input array", () => {
    const current = Object.freeze([lead("demo-1", "Demo one"), lead("server-1", "Old server value")])
    const saved = lead("server-1", "Saved server value")

    expect(upsertPersistedLead(current, saved)).toEqual([
      lead("server-1", "Saved server value"),
      lead("demo-1", "Demo one"),
    ])
    expect(current).toEqual([lead("demo-1", "Demo one"), lead("server-1", "Old server value")])
  })
})

function lead(id: string, company: string): Lead {
  return {
    id,
    company,
    country: "德国",
    countryIso: "DE",
    role: "制造商",
    contact: { name: "Jan Becker", title: "采购经理" },
    verification: ["pending", "pending", "pending"],
    scores: { credibility: 58, maturity: 45, priority: 52 },
    stage: "新发现",
    source: "手动添加",
    lastActivity: "手动添加客户 · 刚刚",
    phone: null,
    email: null,
    customs: null,
    nextReview: "2026-08-11",
    intentProducts: [],
    timeline: [],
    aiInsight: "待验证",
    dealProbability: 5,
  }
}
