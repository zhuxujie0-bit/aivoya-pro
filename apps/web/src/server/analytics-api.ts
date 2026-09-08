import type { PrismaClient } from "@prisma/client"

import type { ActorResolver, RequestActor } from "./request-actor"

export const ANALYTICS_PATH = "/api/v1/analytics/overview"

const FUNNEL_DEFINITIONS = [
  ["discovered", "发现", "时间窗口内新建的 Lead"],
  ["verified", "验证", "时间窗口内通过验证的 Lead"],
  ["reached", "触达", "时间窗口内已发送的 SendJob 对应线索"],
  ["opened", "打开", "时间窗口内产生 opened 事件的线索"],
  ["replied", "回复", "时间窗口内产生 replied 事件或收到站内消息的线索"],
  ["inquiry", "询盘", "时间窗口内被销售分类为询盘的会话"],
  ["deal", "成交", "时间窗口内 status=won 且已关闭的 Deal"],
] as const

const CHANNELS = [
  ["email", "Email", "#265947"],
  ["linkedin", "LinkedIn", "#2B6C9C"],
  ["whatsapp", "WhatsApp", "#3D9A63"],
] as const

type FunnelKey = (typeof FUNNEL_DEFINITIONS)[number][0]
type ChannelKey = (typeof CHANNELS)[number][0]
type RangeKey = "7d" | "30d" | "90d"

interface WindowRange {
  start: Date
  end: Date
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

interface FunnelAggregate {
  values: FunnelValues
  cohorts: Record<FunnelKey, Set<string>>
}

interface AnalyticsTrendPoint {
  date: string
  label: string
  reached: number
  opened: number
  replied: number
  inquiry: number
  deal: number
}

export interface AnalyticsDto {
  ok: true
  range: RangeKey
  lastUpdatedAt: string
  funnel: Array<{
    key: FunnelKey
    label: string
    value: number
    rateFromPrev: number | null
    deltaPt: number | null
    definition: string
  }>
  previousFunnel: Array<{ key: FunnelKey; value: number }>
  channels: Array<{
    key: ChannelKey
    name: string
    color: string
    reached: number
    opened: number
    replied: number
    inquiry: number
    openRate: number | null
    replyRate: number | null
    inquiryRate: number | null
    firstResponseMinutes: number | null
    costPerInquiry: number | null
  }>
  markets: Array<{
    country: string
    iso: string
    reached: number
    replied: number
    inquiries: number
    replyRate: number | null
  }>
  trend: AnalyticsTrendPoint[]
  loop: {
    eventCount: number
    replyRate: number | null
    previousReplyRate: number | null
  }
}

export interface AnalyticsContext {
  prisma: PrismaClient
  actorResolver: ActorResolver
  now?: () => Date
}

export function isAnalyticsApiPath(pathname: string): boolean {
  return pathname === ANALYTICS_PATH
}

export async function handleAnalyticsRequest(
  request: Request,
  context: AnalyticsContext,
): Promise<Response> {
  if (!isAnalyticsApiPath(new URL(request.url).pathname)) return json({ ok: false, error: { message: "接口不存在。" } }, 404)
  if (request.method !== "GET") return json({ ok: false, error: { message: "仅支持 GET。" } }, 405)

  let actor: RequestActor
  try {
    actor = await context.actorResolver.resolve(request)
  } catch {
    return json({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }, 401)
  }

  const now = (context.now ?? (() => new Date()))()
  const range = parseRange(new URL(request.url).searchParams.get("range"))
  const current = makeRange(range, now)
  const previous = {
    start: new Date(current.start.getTime() - (current.end.getTime() - current.start.getTime())),
    end: current.start,
  }
  try {
    const [funnel, previousFunnel, channels, markets, trendRows, eventCount] = await Promise.all([
      aggregateFunnel(context.prisma, actor.tenantId, current),
      aggregateFunnel(context.prisma, actor.tenantId, previous),
      aggregateChannels(context.prisma, actor.tenantId, current),
      aggregateMarkets(context.prisma, actor.tenantId, current),
      aggregateTrend(context.prisma, actor.tenantId, current),
      countInteractionEvents(context.prisma, actor.tenantId, current),
    ])
    const currentReplyRate = cohortRate(funnel.cohorts.reached, funnel.cohorts.replied)
    const previousReplyRate = cohortRate(previousFunnel.cohorts.reached, previousFunnel.cohorts.replied)

    return json({
      ok: true,
      range,
      lastUpdatedAt: now.toISOString(),
      funnel: toFunnelDto(funnel, previousFunnel),
      previousFunnel: toFunnelDto(previousFunnel).map(({ key, value }) => ({ key, value })),
      channels,
      markets,
      trend: trendRows,
      loop: { eventCount, replyRate: currentReplyRate, previousReplyRate },
    } satisfies AnalyticsDto)
  } catch (error) {
    console.warn("[analytics] query failed:", error)
    return json({ ok: false, error: { message: "数据暂不可用，请稍后重试。" } }, 500)
  }
}

async function aggregateFunnel(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<FunnelAggregate> {
  const [leads, verifications, sendJobs, interactions, conversations, incomingMessages, deals] = await Promise.all([
    prisma.lead.findMany({
      where: { tenantId, createdAt: { gte: range.start, lt: range.end } },
      select: { id: true, verificationStatus: true },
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
      where: { tenantId },
      select: { id: true, leadId: true, intent: true, salesCategory: true, updatedAt: true },
    }),
    prisma.message.findMany({
      where: { tenantId, direction: "incoming", createdAt: { gte: range.start, lt: range.end } },
      select: { conversationId: true },
    }),
    prisma.deal.findMany({
      where: { tenantId, status: "won", closedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true },
    }),
  ])

  const conversationLeadIds = new Map(conversations.map((row) => [row.id, row.leadId]))
  const replied = new Set<string>()
  const opened = new Set<string>()
  for (const row of interactions) {
    if (row.type === "opened") opened.add(row.leadId)
    if (row.type === "replied") replied.add(row.leadId)
  }
  for (const row of incomingMessages) {
    const leadId = conversationLeadIds.get(row.conversationId)
    if (leadId) replied.add(leadId)
  }
  const incomingConversationIds = new Set(incomingMessages.map(({ conversationId }) => conversationId))
  const inquiries = new Set(
    conversations
      .filter((row) => row.leadId && isInquiry(row.intent, row.salesCategory)
        && (inRange(row.updatedAt, range) || incomingConversationIds.has(row.id)))
      .map((row) => row.leadId as string),
  )
  const cohorts: FunnelAggregate["cohorts"] = {
    discovered: new Set(leads.map((row) => row.id)),
    verified: new Set([
      ...leads.filter((row) => row.verificationStatus === "verified").map((row) => row.id),
      ...verifications.map((row) => row.leadId),
    ]),
    reached: new Set(sendJobs.map((row) => row.leadId)),
    opened,
    replied,
    inquiry: inquiries,
    deal: new Set(deals.map((row) => row.leadId)),
  }
  return { values: {
    discovered: cohorts.discovered.size,
    verified: cohorts.verified.size,
    reached: cohorts.reached.size,
    opened: cohorts.opened.size,
    replied: cohorts.replied.size,
    inquiry: cohorts.inquiry.size,
    deal: cohorts.deal.size,
  }, cohorts }
}

async function aggregateChannels(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<AnalyticsDto["channels"]> {
  const [steps, sentJobs, interactions, conversations, messages] = await Promise.all([
    prisma.campaignStep.findMany({ where: { tenantId }, select: { id: true, channel: true } }),
    prisma.sendJob.findMany({
      where: { tenantId, status: "sent", updatedAt: { gte: range.start, lt: range.end } },
      select: { stepId: true, leadId: true },
    }),
    prisma.interactionEvent.findMany({
      where: { tenantId, type: { in: ["opened", "replied"] }, createdAt: { gte: range.start, lt: range.end } },
      select: { channel: true, type: true, leadId: true },
    }),
    prisma.conversation.findMany({
      where: { tenantId },
      select: { id: true, leadId: true, channel: true, intent: true, salesCategory: true, updatedAt: true },
    }),
    prisma.message.findMany({
      where: { tenantId, createdAt: { lt: range.end } },
      select: { conversationId: true, direction: true, status: true, createdAt: true, sentAt: true, receivedAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ])
  const stepChannels = new Map(steps.map((row) => [row.id, row.channel as ChannelKey]))
  const byChannel = new Map<ChannelKey, {
    reached: Set<string>
    opened: Set<string>
    replied: Set<string>
    inquiry: Set<string>
    responseMinutes: number[]
  }>(CHANNELS.map(([key]) => [key, {
    reached: new Set(), opened: new Set(), replied: new Set(), inquiry: new Set(), responseMinutes: [],
  }]))

  for (const row of sentJobs) {
    const channel = stepChannels.get(row.stepId)
    if (channel && byChannel.has(channel)) byChannel.get(channel)!.reached.add(row.leadId)
  }
  for (const row of interactions) {
    const channel = row.channel as ChannelKey
    const current = byChannel.get(channel)
    if (!current) continue
    if (row.type === "opened") current.opened.add(row.leadId)
    if (row.type === "replied") current.replied.add(row.leadId)
  }
  const conversationChannels = new Map(conversations.map((row) => [row.id, { channel: row.channel as ChannelKey, leadId: row.leadId }]))
  const currentIncoming = messages.filter((row) => row.direction === "incoming"
    && inRange(messageEventAt(row), range))
  const incomingConversationIds = new Set(currentIncoming.map(({ conversationId }) => conversationId))
  for (const row of conversations) {
    const current = byChannel.get(row.channel as ChannelKey)
    if (current && row.leadId && isInquiry(row.intent, row.salesCategory)
      && (inRange(row.updatedAt, range) || incomingConversationIds.has(row.id))) {
      current.inquiry.add(row.leadId)
    }
  }
  for (const row of currentIncoming) {
    const conversation = conversationChannels.get(row.conversationId)
    const current = conversation ? byChannel.get(conversation.channel) : undefined
    if (!current) continue
    if (conversation?.leadId) current.replied.add(conversation.leadId)
  }
  for (const conversation of conversations) {
    const current = byChannel.get(conversation.channel as ChannelKey)
    if (!current) continue
    const conversationMessages = messages.filter(({ conversationId }) => conversationId === conversation.id)
    const firstIncoming = conversationMessages
      .filter((message) => message.direction === "incoming" && inRange(messageEventAt(message), range))
      .sort((left, right) => messageEventAt(left).getTime() - messageEventAt(right).getTime())[0]
    if (!firstIncoming) continue
    const incomingAt = messageEventAt(firstIncoming)
    const sentAt = conversationMessages
      .filter((message) => message.direction === "outgoing" && isActuallySent(message.status)
        && messageEventAt(message) <= incomingAt)
      .map(messageEventAt)
      .sort((left, right) => left.getTime() - right.getTime())
      .at(-1)
    if (sentAt) current.responseMinutes.push((incomingAt.getTime() - sentAt.getTime()) / 60000)
  }

  return CHANNELS.map(([key, name, color]) => {
    const current = byChannel.get(key)!
    return {
      key, name, color,
      reached: current.reached.size,
      opened: current.opened.size,
      replied: current.replied.size,
      inquiry: current.inquiry.size,
      openRate: cohortRate(current.reached, current.opened),
      replyRate: cohortRate(current.reached, current.replied),
      inquiryRate: cohortRate(current.reached, current.inquiry),
      firstResponseMinutes: current.responseMinutes.length > 0
        ? average(current.responseMinutes)
        : null,
      costPerInquiry: null,
    }
  })
}

async function aggregateMarkets(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<AnalyticsDto["markets"]> {
  const [companies, sendJobs, interactions, conversations, messages] = await Promise.all([
    prisma.company.findMany({ where: { tenantId }, select: { id: true, country: true } }),
    prisma.sendJob.findMany({
      where: { tenantId, status: "sent", updatedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true },
    }),
    prisma.interactionEvent.findMany({
      where: { tenantId, type: "replied", createdAt: { gte: range.start, lt: range.end } },
      select: { leadId: true },
    }),
    prisma.conversation.findMany({
      where: { tenantId },
      select: { id: true, leadId: true, intent: true, salesCategory: true, updatedAt: true },
    }),
    prisma.message.findMany({
      where: { tenantId, direction: "incoming", createdAt: { gte: range.start, lt: range.end } },
      select: { conversationId: true },
    }),
  ])
  const reached = new Set(sendJobs.map((row) => row.leadId))
  const replied = new Set(interactions.map((row) => row.leadId))
  const conversationsById = new Map(conversations.map((row) => [row.id, row]))
  for (const message of messages) {
    const conversation = conversationsById.get(message.conversationId)
    if (conversation?.leadId) replied.add(conversation.leadId)
  }
  const incomingConversationIds = new Set(messages.map(({ conversationId }) => conversationId))
  const inquiries = new Set(conversations.filter((row) => row.leadId && isInquiry(row.intent, row.salesCategory)
    && (inRange(row.updatedAt, range) || incomingConversationIds.has(row.id))).map((row) => row.leadId as string))
  const relevantLeadIds = new Set([...reached, ...replied, ...inquiries])
  const leads = relevantLeadIds.size === 0 ? [] : await prisma.lead.findMany({
    where: { tenantId, id: { in: [...relevantLeadIds] } },
    select: { id: true, companyId: true },
  })
  const countries = new Map(companies.map((row) => [row.id, row.country?.trim() ?? ""]))
  const leadCountries = new Map(leads.map((row) => [row.id, countries.get(row.companyId) ?? ""]))
  const grouped = new Map<string, { country: string; reached: number; replied: number; inquiries: number }>()
  for (const country of leadCountries.values()) {
    if (!country) continue
    if (!grouped.has(country)) grouped.set(country, { country, reached: 0, replied: 0, inquiries: 0 })
  }
  for (const leadId of reached) incrementMarket(grouped, leadCountries.get(leadId), "reached")
  for (const leadId of replied) incrementMarket(grouped, leadCountries.get(leadId), "replied")
  for (const leadId of inquiries) incrementMarket(grouped, leadCountries.get(leadId), "inquiries")
  return [...grouped.values()]
    .map((row) => {
      const countryLeadIds = new Set([...relevantLeadIds].filter((leadId) => leadCountries.get(leadId) === row.country))
      return {
        ...row,
        iso: countryIso(row.country),
        replyRate: cohortRate(
          new Set([...reached].filter((leadId) => countryLeadIds.has(leadId))),
          new Set([...replied].filter((leadId) => countryLeadIds.has(leadId))),
        ),
      }
    })
    .sort((a, b) => b.inquiries - a.inquiries || b.reached - a.reached)
}

async function aggregateTrend(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<AnalyticsTrendPoint[]> {
  const [sendJobs, interactions, conversations, messages, deals] = await Promise.all([
    prisma.sendJob.findMany({
      where: { tenantId, status: "sent", updatedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true, updatedAt: true },
    }),
    prisma.interactionEvent.findMany({
      where: { tenantId, type: { in: ["opened", "replied"] }, createdAt: { gte: range.start, lt: range.end } },
      select: { leadId: true, type: true, createdAt: true },
    }),
    prisma.conversation.findMany({
      where: { tenantId },
      select: { id: true, leadId: true, intent: true, salesCategory: true, updatedAt: true },
    }),
    prisma.message.findMany({
      where: { tenantId, direction: "incoming", createdAt: { gte: range.start, lt: range.end } },
      select: { conversationId: true, createdAt: true },
    }),
    prisma.deal.findMany({
      where: { tenantId, status: "won", closedAt: { gte: range.start, lt: range.end } },
      select: { leadId: true, closedAt: true },
    }),
  ])
  const conversationById = new Map(conversations.map((row) => [row.id, row]))
  const days = new Map<string, {
    reached: Set<string>
    opened: Set<string>
    replied: Set<string>
    inquiry: Set<string>
    deal: Set<string>
  }>()
  const getDay = (date: Date) => {
    const key = date.toISOString().slice(0, 10)
    const current = days.get(key) ?? { reached: new Set(), opened: new Set(), replied: new Set(), inquiry: new Set(), deal: new Set() }
    days.set(key, current)
    return current
  }
  for (const row of sendJobs) getDay(row.updatedAt).reached.add(row.leadId)
  for (const row of interactions) {
    const point = getDay(row.createdAt)
    if (row.type === "opened") point.opened.add(row.leadId)
    if (row.type === "replied") point.replied.add(row.leadId)
  }
  for (const row of conversations) {
    if (row.leadId && isInquiry(row.intent, row.salesCategory) && inRange(row.updatedAt, range)) {
      getDay(row.updatedAt).inquiry.add(row.leadId)
    }
  }
  for (const row of messages) {
    const conversation = conversationById.get(row.conversationId)
    const leadId = conversation?.leadId
    if (leadId) getDay(row.createdAt).replied.add(leadId)
    if (leadId && conversation && isInquiry(conversation.intent, conversation.salesCategory)) {
      getDay(row.createdAt).inquiry.add(leadId)
    }
  }
  for (const row of deals) if (row.closedAt) getDay(row.closedAt).deal.add(row.leadId)
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, row]) => ({
    date,
    label: date.slice(5),
    reached: row.reached.size,
    opened: row.opened.size,
    replied: row.replied.size,
    inquiry: row.inquiry.size,
    deal: row.deal.size,
  }))
}

async function countInteractionEvents(prisma: PrismaClient, tenantId: string, range: WindowRange): Promise<number> {
  const rows = await prisma.interactionEvent.findMany({
    where: { tenantId, createdAt: { gte: range.start, lt: range.end } },
    select: { id: true },
  })
  return rows.length
}

function toFunnelDto(aggregate: FunnelAggregate, previous?: FunnelAggregate): AnalyticsDto["funnel"] {
  return FUNNEL_DEFINITIONS.map(([key, label, definition], index) => {
    const previousKey = index > 0 ? FUNNEL_DEFINITIONS[index - 1]![0] : null
    const previousRate = previous && index > 0
      ? cohortRate(previous.cohorts[previousKey!], previous.cohorts[key])
      : null
    const currentRate = previousKey === null ? null : cohortRate(aggregate.cohorts[previousKey], aggregate.cohorts[key])
    return {
      key,
      label,
      value: aggregate.values[key],
      rateFromPrev: currentRate,
      deltaPt: currentRate !== null && previousRate !== null ? currentRate - previousRate : null,
      definition,
    }
  })
}

function isInquiry(intent: string, salesCategory: string | null): boolean {
  return intent === "询盘" || salesCategory === "qualified_prospect" || salesCategory === "customer_buyer"
}

function cohortRate(denominator: ReadonlySet<string>, numerator: ReadonlySet<string>): number | null {
  if (denominator.size === 0) return null
  let overlap = 0
  for (const id of numerator) if (denominator.has(id)) overlap += 1
  return (overlap / denominator.size) * 100
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function incrementMarket(
  grouped: Map<string, { country: string; reached: number; replied: number; inquiries: number }>,
  country: string | undefined,
  field: "reached" | "replied" | "inquiries",
) {
  if (!country) return
  const row = grouped.get(country)
  if (row) row[field] += 1
}

function parseRange(value: string | null): RangeKey {
  return value === "7d" || value === "90d" ? value : "30d"
}

function makeRange(range: RangeKey, end: Date): WindowRange {
  const days = range === "7d" ? 7 : range === "90d" ? 90 : 30
  return { start: new Date(end.getTime() - days * 24 * 60 * 60 * 1000), end }
}

function inRange(value: Date, range: WindowRange): boolean {
  return value >= range.start && value < range.end
}

function messageEventAt(message: { createdAt: Date; sentAt?: Date | null; receivedAt?: Date | null }): Date {
  return message.receivedAt ?? message.sentAt ?? message.createdAt
}

function isActuallySent(status: string): boolean {
  return status === "provider-accepted" || status === "sent" || status === "delivered" || status === "read"
}

function countryIso(country: string): string {
  const aliases: Record<string, string> = {
    "德国": "DE", germany: "DE", de: "DE", "美国": "US", usa: "US", us: "US",
    "墨西哥": "MX", mexico: "MX", mx: "MX", "波兰": "PL", poland: "PL", pl: "PL",
    "阿联酋": "AE", "阿拉伯联合酋长国": "AE", "united arab emirates": "AE", ae: "AE",
    "越南": "VN", vietnam: "VN", vn: "VN", "巴西": "BR", brazil: "BR", br: "BR",
  }
  const normalized = country.trim().toLowerCase()
  return aliases[normalized] ?? (/^[a-z]{2}$/i.test(country.trim()) ? country.trim().toUpperCase() : "")
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  })
}
