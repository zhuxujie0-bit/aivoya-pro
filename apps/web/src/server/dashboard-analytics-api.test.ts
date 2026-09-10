import { describe, expect, it } from "vitest"

import {
  handleDashboardAnalyticsRequest,
  type DashboardAnalyticsContext,
} from "./dashboard-analytics-api"

const NOW = new Date("2026-09-06T12:00:00.000Z")

function row(tenantId: string, values: Record<string, unknown>) {
  return { tenantId, ...values }
}

function delegate<T extends Record<string, unknown>>(rows: T[], calls: Array<{ where?: Record<string, unknown> }>) {
  return {
    async findMany(input: { where?: Record<string, unknown> }) {
      calls.push(input)
      return rows.filter((candidate) => matches(candidate, input.where ?? {}))
    },
  }
}

function matches(candidate: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = candidate[key]
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      const condition = expected as { gte?: unknown; lt?: unknown; in?: unknown[] }
      if (condition.in) return condition.in.includes(actual)
      if (condition.gte !== undefined && !(actual instanceof Date) || condition.lt !== undefined && !(actual instanceof Date)) return false
      if (condition.gte !== undefined && (actual as Date) < (condition.gte as Date)) return false
      if (condition.lt !== undefined && (actual as Date) >= (condition.lt as Date)) return false
      return true
    }
    return actual === expected
  })
}

function contextFor(input: {
  leads?: Array<Record<string, unknown>>
  verifications?: Array<Record<string, unknown>>
  sendJobs?: Array<Record<string, unknown>>
  interactions?: Array<Record<string, unknown>>
  conversations?: Array<Record<string, unknown>>
  messages?: Array<Record<string, unknown>>
  deals?: Array<Record<string, unknown>>
  campaigns?: Array<Record<string, unknown>>
  companies?: Array<Record<string, unknown>>
}) {
  const calls: Array<{ where?: Record<string, unknown> }> = []
  const prisma = {
    lead: delegate(input.leads ?? [], calls),
    verificationResult: delegate(input.verifications ?? [], calls),
    sendJob: delegate(input.sendJobs ?? [], calls),
    interactionEvent: delegate(input.interactions ?? [], calls),
    conversation: delegate(input.conversations ?? [], calls),
    message: delegate(input.messages ?? [], calls),
    deal: delegate(input.deals ?? [], calls),
    campaign: delegate(input.campaigns ?? [], calls),
    company: delegate(input.companies ?? [], calls),
  } as unknown as DashboardAnalyticsContext["prisma"]
  const context: DashboardAnalyticsContext = {
    prisma,
    now: () => NOW,
    actorResolver: { resolve: async () => ({ tenantId: "tenant-a", userId: "user-a", role: "sales" }) },
  }
  return { context, calls }
}

async function get(context: DashboardAnalyticsContext) {
  const response = await handleDashboardAnalyticsRequest(
    new Request("http://localhost/api/v1/dashboard/analytics?range=30d"),
    context,
  )
  expect(response.status).toBe(200)
  return await response.json() as {
    funnel: Array<{ key: string; value: number }>
    previousFunnel: Array<{ key: string; value: number }>
    channels: Array<{ key: string; value: number; replyRate: number }>
    markets: Array<{ country: string; customers: number; monthlyNew: number }>
    summary: {
      verified: { value: number; passRate: number | null }
      inquiries: { value: number; delta: number }
      deals: { count: number; amount: number | null; currency: string | null; deltaPct: number | null }
    }
  }
}

describe("dashboard analytics aggregation", () => {
  it("aggregates each dashboard block from tenant-scoped Web rows", async () => {
    const at = new Date("2026-09-04T10:00:00.000Z")
    const { context, calls } = contextFor({
      leads: [
        row("tenant-a", { id: "lead-a", companyId: "company-de", verificationStatus: "verified", createdAt: at }),
        row("tenant-a", { id: "lead-b", companyId: "company-us", verificationStatus: "unknown", createdAt: at }),
        row("tenant-a", { id: "lead-c", companyId: "company-mx", verificationStatus: "unknown", createdAt: at }),
        row("tenant-b", { id: "foreign", companyId: "company-de", verificationStatus: "verified", createdAt: at }),
      ],
      verifications: [row("tenant-a", { leadId: "lead-b", status: "verified", capturedAt: at })],
      sendJobs: [
        row("tenant-a", { leadId: "lead-a", campaignId: "campaign-email", status: "sent", updatedAt: at }),
        row("tenant-a", { leadId: "lead-b", campaignId: "campaign-linkedin", status: "sent", updatedAt: at }),
        row("tenant-a", { leadId: "lead-c", campaignId: "campaign-whatsapp", status: "sent", updatedAt: at }),
      ],
      interactions: [
        row("tenant-a", { leadId: "lead-a", type: "opened", channel: "email", createdAt: at }),
        row("tenant-a", { leadId: "lead-b", type: "replied", channel: "linkedin", createdAt: at }),
      ],
      conversations: [
        row("tenant-a", { id: "conversation-b", leadId: "lead-b", intent: "一般沟通", salesCategory: "uncertain", updatedAt: at }),
        row("tenant-a", { id: "conversation-c", leadId: "lead-c", intent: "询盘", salesCategory: "uncertain", updatedAt: at }),
        row("tenant-b", { id: "conversation-foreign", leadId: "foreign", intent: "询盘", salesCategory: "customer_buyer", updatedAt: at }),
      ],
      messages: [row("tenant-a", { conversationId: "conversation-b", direction: "incoming", channel: "email", createdAt: at })],
      deals: [row("tenant-a", { id: "deal-a", leadId: "lead-b", status: "won", amount: 125000.5, currency: "USD", closedAt: at })],
      campaigns: [
        row("tenant-a", { id: "campaign-email", channel: "email" }),
        row("tenant-a", { id: "campaign-linkedin", channel: "linkedin" }),
        row("tenant-a", { id: "campaign-whatsapp", channel: "whatsapp" }),
      ],
      companies: [
        row("tenant-a", { id: "company-de", country: "德国" }),
        row("tenant-a", { id: "company-us", country: "美国" }),
        row("tenant-a", { id: "company-mx", country: "墨西哥" }),
        row("tenant-b", { id: "company-de", country: "德国" }),
      ],
    })

    const body = await get(context)
    expect(body.funnel.map((stage) => stage.value)).toEqual([3, 2, 3, 1, 1, 1, 1])
    expect(body.channels).toEqual([
      expect.objectContaining({ key: "email", value: 1, replyRate: 100 }),
      expect.objectContaining({ key: "linkedin", value: 1, replyRate: 100 }),
      expect.objectContaining({ key: "whatsapp", value: 1, replyRate: 0 }),
    ])
    expect(body.markets).toEqual([
      expect.objectContaining({ country: "Germany", iso: "DE", customers: 1, monthlyNew: 1 }),
      expect.objectContaining({ country: "United States", iso: "US", customers: 1, monthlyNew: 1 }),
      expect.objectContaining({ country: "Mexico", iso: "MX", customers: 1, monthlyNew: 1 }),
    ])
    expect(body.summary).toEqual({
      verified: { value: 2, passRate: (2 / 3) * 100 },
      inquiries: { value: 1, delta: 1 },
      deals: { count: 1, amount: 125000.5, currency: "USD", deltaPct: null },
    })
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((call) => call.where?.tenantId === "tenant-a")).toBe(true)
  })

  it("returns zero and empty market data for an empty tenant without mock filler", async () => {
    const { context } = contextFor({})
    const body = await get(context)
    expect(body.funnel.every((stage) => stage.value === 0)).toBe(true)
    expect(body.previousFunnel.every((stage) => stage.value === 0)).toBe(true)
    expect(body.channels.every((channel) => channel.value === 0 && channel.replyRate === 0)).toBe(true)
    expect(body.markets).toEqual([])
  })

  it("changes the final funnel level when a won Deal row is written", async () => {
    const at = new Date("2026-08-20T10:00:00.000Z")
    const deals: Array<Record<string, unknown>> = []
    const { context } = contextFor({ deals })
    expect((await get(context)).funnel.at(-1)?.value).toBe(0)
    deals.push(row("tenant-a", { id: "deal-uneven-17", leadId: "lead-a", status: "won", closedAt: at }))
    expect((await get(context)).funnel.at(-1)?.value).toBe(1)
  })

  it("keeps deal amount unavailable when a won deal has no amount", async () => {
    const at = new Date("2026-08-20T10:00:00.000Z")
    const { context } = contextFor({
      deals: [row("tenant-a", { id: "deal-no-amount", leadId: "lead-a", status: "won", currency: "USD", closedAt: at })],
    })
    const body = await get(context)
    expect(body.summary.deals).toEqual({ count: 1, amount: null, currency: "USD", deltaPct: null })
  })
})
