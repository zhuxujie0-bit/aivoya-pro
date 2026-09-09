import type { PrismaClient } from "@prisma/client"

import type { RequestActor, ActorResolver } from "./request-actor"

export const DASHBOARD_ANALYTICS_PATH = "/api/v1/dashboard/analytics"

const FUNNEL_DEFINITIONS = [
  ["discovered", "发现", "时间窗口内新建的 Lead"],
  ["verified", "验证", "时间窗口内有 verified Lead 或 VerificationResult 的线索"],
  ["reached", "触达", "时间窗口内 status=sent 的 SendJob 对应线索"],
  ["opened", "打开", "时间窗口内有 opened InteractionEvent 的线索"],
  ["replied", "回复", "时间窗口内有 replied InteractionEvent 或 incoming Message 的线索"],
  ["inquiry", "询盘", "时间窗口内 intent=询盘 或销售分类为 qualified_prospect/customer_buyer 的会话"],
  ["deal", "成交", "时间窗口内 status=won 且有 closedAt 的 Deal"],
] as const

const CHANNELS = [
  ["email", "Email", "#D98E2B"],
  ["linkedin", "LinkedIn", "#2B6C9C"],
  ["whatsapp", "WhatsApp", "#3D9A63"],
] as const

type FunnelKey = (typeof FUNNEL_DEFINITIONS)[number][0]
type ChannelKey = (typeof CHANNELS)[number][0]
type RangeKey = "today" | "7d" | "30d" | "90d"

interface WindowRange {
  start: Date
  end: Date
}

interface LeadRow {
  id: string
  companyId: string
  verificationStatus: string
  createdAt: Date
}

interface FunnelValues {
  discovered: number
  verified: number
  reached: number
  opened: number
  replied: number
  inquiry: number
  deal: number
}

interface DealSummary {
  count: number
  amount: number | null
  currency: string | null
}

interface FunnelAggregation {
  values: FunnelValues
  deals: DealSummary
}

export interface DashboardAnalyticsDto {
  ok: true
  range: RangeKey
  asOf: string
  funnel: Array<{
    key: FunnelKey
    label: string
    copySource?: "dashboard_funnel"
    value: number
    rateFromPrev: number | null
    definition: string
  }>
  previousFunnel: Array<{ key: FunnelKey; value: number }>
  channels: Array<{
    key: ChannelKey
    name: string
    value: number
    replyRate: number
    color: string
  }>
  markets: Array<{
    country: string
    iso: string
    customers: number
    monthlyNew: number
  }>
  summary: {
    verified: {
      value: number
      passRate: number | null
    }
    inquiries: {
      value: number
      delta: number
    }
    deals: DealSummary & {
      deltaPct: number | null
    }
  }
}

export interface DashboardAnalyticsContext {
  prisma: PrismaClient
  actorResolver: ActorResolver
  now?: () => Date
}

export function isDashboardAnalyticsApiPath(pathname: string): boolean {
  return pathname === DASHBOARD_ANALYTICS_PATH
}

export async function handleDashboardAnalyticsRequest(
  request: Request,
  context: DashboardAnalyticsContext,
): Promise<Response> {
  if (!isDashboardAnalyticsApiPath(new URL(request.url).pathname)) return json({ ok: false, error: { message: "接口不存在。" } }, 404)
  if (request.method !== "GET") return json({ ok: false, error: { message: "仅支持 GET。" } }, 405)

  let actor: RequestActor
  try {
    actor = await context.actorResolver.resolve(request)
  } catch {
    return json({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }, 401)
  }

  try {
    const url = new URL(request.url)
    const range = parseRange(url.searchParams.get("range"))
    const end = (context.now ?? (() => new Date()))()
    const current = makeRange(range, end)
    const previous = {
      start: new Date(current.start.getTime() - (current.end.getTime() - current.start.getTime())),
      end: current.start,
    }
    const [funnel, previousFunnel, channels, markets] = await Promise.all([
      aggregateFunnel(context.prisma, actor.tenantId, current),
      aggregateFunnel(context.prisma, actor.tenantId, previous),
      aggregateChannels(context.prisma, actor.tenantId, current),
      aggregateMarkets(context.prisma, actor.tenantId, current),
    ])

    return json({
      ok: true,
      range,
      asOf: end.toISOString(),
      funnel: toFunnelDto(funnel.values),
      previousFunnel: toFunnelDto(previousFunnel.values).map(({ key, value }) => ({ key, value })),
      channels,
      markets,
      summary: toSummaryDto(funnel, previousFunnel),
    } satisfies DashboardAnalyticsDto)
  } catch (error) {
    console.warn("[dashboard-analytics] query failed:", error)
    return json({ ok: false, error: { code: "dashboard_analytics_unavailable", message: "仪表盘数据暂时不可用，请稍后重试。" } }, 500)
  }
}

async function aggregateFunnel(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<FunnelAggregation> {
  const [leads, verifications, sendJobs, interactions, conversations, incomingMessages, deals] = await Promise.all([
    prisma.lead.findMany({
      where: { tenantId, createdAt: { gte: range.start, lt: range.end } },
      select: { id: true, companyId: true, verificationStatus: true, createdAt: true },
    }),
    prisma.verificationResult.findMany({
      where: { tenantId, status: "verified", capturedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true },
    }),
    prisma.sendJob.findMany({
      where: { tenantId, status: "sent", updatedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true },
    }),
    prisma.interactionEvent.findMany({
      where: { tenantId, type: { in: ["opened", "replied"] }, createdAt: { gte: range.start, lt: range.end } },
      select: { leadId: true, type: true },
    }),
    prisma.conversation.findMany({
      where: { tenantId, updatedAt: { gte: range.start, lt: range.end } },
      select: { id: true, leadId: true, intent: true, salesCategory: true },
    }),
    prisma.message.findMany({
      where: { tenantId, direction: "incoming", createdAt: { gte: range.start, lt: range.end } },
      select: { conversationId: true },
    }),
    prisma.deal.findMany({
      where: { tenantId, status: "won", closedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true, amount: true, currency: true },
    }),
  ])

  const typedLeads = leads as LeadRow[]
  const conversationLeadIds = new Map((conversations as Array<{ id: string; leadId: string | null }>).map((row) => [row.id, row.leadId]))
  const replied = new Set<string>()
  for (const row of interactions as Array<{ leadId: string; type: string }>) {
    if (row.type === "replied" && row.leadId) replied.add(row.leadId)
  }
  for (const row of incomingMessages as Array<{ conversationId: string }>) {
    const leadId = conversationLeadIds.get(row.conversationId)
    if (leadId) replied.add(leadId)
  }

  const inquiries = new Set<string>()
  for (const row of conversations as Array<{ leadId: string | null; intent: string; salesCategory: string | null }>) {
    if (row.leadId && (row.intent === "询盘" || row.salesCategory === "qualified_prospect" || row.salesCategory === "customer_buyer")) {
      inquiries.add(row.leadId)
    }
  }

  const values = {
    discovered: new Set(typedLeads.map((row) => row.id)).size,
    verified: new Set([
      ...typedLeads.filter((row) => row.verificationStatus === "verified").map((row) => row.id),
      ...(verifications as Array<{ leadId: string }>).map((row) => row.leadId),
    ]).size,
    reached: new Set((sendJobs as Array<{ leadId: string }>).map((row) => row.leadId)).size,
    opened: new Set((interactions as Array<{ leadId: string; type: string }>)
      .filter((row) => row.type === "opened")
      .map((row) => row.leadId)).size,
    replied: replied.size,
    inquiry: inquiries.size,
    deal: deals.length,
  }
  return { values, deals: summarizeDeals(deals as Array<{ amount: unknown; currency: string | null }>) }
}

async function aggregateChannels(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<DashboardAnalyticsDto["channels"]> {
  const [campaigns, sentJobs, replies, incomingMessages] = await Promise.all([
    prisma.campaign.findMany({ where: { tenantId }, select: { id: true, channel: true } }),
    prisma.sendJob.findMany({
      where: { tenantId, status: "sent", updatedAt: { gte: range.start, lt: range.end } },
      select: { campaignId: true, leadId: true },
    }),
    prisma.interactionEvent.findMany({
      where: { tenantId, type: "replied", createdAt: { gte: range.start, lt: range.end } },
      select: { channel: true, leadId: true },
    }),
    prisma.message.findMany({
      where: { tenantId, direction: "incoming", createdAt: { gte: range.start, lt: range.end } },
      select: { channel: true, conversationId: true },
    }),
  ])
  const campaignChannels = new Map((campaigns as Array<{ id: string; channel: string }>).map((row) => [row.id, row.channel]))
  const sentByChannel = new Map<ChannelKey, number>(CHANNELS.map(([key]) => [key, 0]))
  for (const job of sentJobs as Array<{ campaignId: string; leadId: string }>) {
    const channel = campaignChannels.get(job.campaignId) as ChannelKey | undefined
    if (channel && sentByChannel.has(channel)) sentByChannel.set(channel, (sentByChannel.get(channel) ?? 0) + 1)
  }
  const repliedByChannel = new Map<ChannelKey, Set<string>>(CHANNELS.map(([key]) => [key, new Set<string>()]))
  for (const row of replies as Array<{ channel: string; leadId: string }>) {
    const channel = row.channel as ChannelKey
    if (repliedByChannel.has(channel)) repliedByChannel.get(channel)!.add(row.leadId)
  }
  for (const row of incomingMessages as Array<{ channel: string; conversationId: string }>) {
    const channel = row.channel as ChannelKey
    if (repliedByChannel.has(channel)) repliedByChannel.get(channel)!.add(`conversation:${row.conversationId}`)
  }
  return CHANNELS.map(([key, name, color]) => ({
    key,
    name,
    value: sentByChannel.get(key) ?? 0,
    replyRate: (sentByChannel.get(key) ?? 0) > 0
      ? ((repliedByChannel.get(key)?.size ?? 0) / (sentByChannel.get(key) ?? 1)) * 100
      : 0,
    color,
  }))
}

async function aggregateMarkets(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<DashboardAnalyticsDto["markets"]> {
  const [leads, companies] = await Promise.all([
    prisma.lead.findMany({ where: { tenantId }, select: { id: true, companyId: true, createdAt: true } }),
    prisma.company.findMany({ where: { tenantId }, select: { id: true, country: true } }),
  ])
  const countries = new Map((companies as Array<{ id: string; country: string | null }>).map((row) => [row.id, row.country?.trim() ?? ""]))
  const monthStart = new Date(Date.UTC(range.end.getUTCFullYear(), range.end.getUTCMonth(), 1))
  const grouped = new Map<string, { country: string; customers: number; monthlyNew: number }>()
  for (const lead of leads as Array<{ id: string; companyId: string; createdAt: Date }>) {
    const country = countries.get(lead.companyId) ?? ""
    if (!country) continue
    const current = grouped.get(country) ?? { country, customers: 0, monthlyNew: 0 }
    current.customers += 1
    if (lead.createdAt >= monthStart && lead.createdAt < range.end) current.monthlyNew += 1
    grouped.set(country, current)
  }
  return [...grouped.values()]
    .map((row) => ({ ...row, iso: countryIso(row.country) }))
    .sort((a, b) => b.customers - a.customers)
}

function toFunnelDto(values: FunnelValues): DashboardAnalyticsDto["funnel"] {
  return FUNNEL_DEFINITIONS.map(([key, label, definition], index) => {
    const value = values[key]
    const previous = index > 0 ? values[FUNNEL_DEFINITIONS[index - 1]![0]] : null
    return {
      key,
      label,
      copySource: "dashboard_funnel",
      value,
      rateFromPrev: previous && previous > 0 ? (value / previous) * 100 : null,
      definition,
    }
  })
}

function toSummaryDto(current: FunnelAggregation, previous: FunnelAggregation): DashboardAnalyticsDto["summary"] {
  const funnel = toFunnelDto(current.values)
  const verified = funnel.find((stage) => stage.key === "verified")
  return {
    verified: {
      value: current.values.verified,
      passRate: verified?.rateFromPrev ?? null,
    },
    inquiries: {
      value: current.values.inquiry,
      delta: current.values.inquiry - previous.values.inquiry,
    },
    deals: {
      ...current.deals,
      deltaPct: previous.deals.count > 0
        ? ((current.deals.count - previous.deals.count) / previous.deals.count) * 100
        : null,
    },
  }
}

function summarizeDeals(rows: Array<{ amount: unknown; currency: string | null }>): DealSummary {
  if (rows.length === 0) return { count: 0, amount: 0, currency: "USD" }

  const currencies = new Set(rows.map((row) => row.currency?.trim().toUpperCase() || "USD"))
  const currency = currencies.size === 1 ? [...currencies][0]! : null
  const amounts = rows.map((row) => toAmount(row.amount))
  const amount = currency && amounts.every((value) => value !== null)
    ? amounts.reduce((sum, value) => sum + (value ?? 0), 0)
    : null
  return { count: rows.length, amount, currency }
}

function toAmount(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : null
}

function parseRange(value: string | null): RangeKey {
  return value === "today" || value === "7d" || value === "90d" ? value : "30d"
}

function makeRange(range: RangeKey, end: Date): WindowRange {
  const start = new Date(end)
  if (range === "today") {
    start.setHours(0, 0, 0, 0)
  } else {
    const days = range === "7d" ? 7 : range === "90d" ? 90 : 30
    start.setTime(end.getTime() - days * 24 * 60 * 60 * 1000)
  }
  return { start, end }
}

function countryIso(country: string): string {
  const normalized = country.trim().toLowerCase()
  const aliases: Record<string, string> = {
    "德国": "DE", germany: "DE", de: "DE",
    "美国": "US", "美国合众国": "US", usa: "US", us: "US",
    "墨西哥": "MX", mexico: "MX", mx: "MX",
    "波兰": "PL", poland: "PL", pl: "PL",
    "阿联酋": "AE", "阿拉伯联合酋长国": "AE", "united arab emirates": "AE", ae: "AE",
    "越南": "VN", vietnam: "VN", vn: "VN",
    "巴西": "BR", brazil: "BR", br: "BR",
  }
  if (aliases[normalized]) return aliases[normalized]
  return /^[a-z]{2}$/i.test(country.trim()) ? country.trim().toUpperCase() : ""
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  })
}
