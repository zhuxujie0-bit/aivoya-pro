import { describe, expect, it } from 'vitest'
import { handleAnalyticsRequest, type AnalyticsContext } from './analytics-api'

const NOW = new Date('2026-09-06T12:00:00.000Z')

function matches(candidate: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = candidate[key]
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const condition = expected as { gte?: unknown; lt?: unknown; in?: unknown[] }
      if (condition.in) return condition.in.includes(actual)
      if (condition.gte !== undefined && (actual as Date) < (condition.gte as Date)) return false
      if (condition.lt !== undefined && (actual as Date) >= (condition.lt as Date)) return false
      return true
    }
    return actual === expected
  })
}

function delegate(rows: Array<Record<string, unknown>>, calls: Array<{ where?: Record<string, unknown> }>) {
  return {
    async findMany(input: { where?: Record<string, unknown> }) {
      calls.push(input)
      return rows.filter((candidate) => matches(candidate, input.where ?? {}))
    },
  }
}

function contextFor(input: Partial<Record<string, Array<Record<string, unknown>>>> = {}) {
  const calls: Array<{ where?: Record<string, unknown> }> = []
  const prisma = {
    lead: delegate(input.lead ?? [], calls),
    verificationResult: delegate(input.verificationResult ?? [], calls),
    sendJob: delegate(input.sendJob ?? [], calls),
    interactionEvent: delegate(input.interactionEvent ?? [], calls),
    conversation: delegate(input.conversation ?? [], calls),
    message: delegate(input.message ?? [], calls),
    deal: delegate(input.deal ?? [], calls),
    campaign: delegate(input.campaign ?? [], calls),
    campaignStep: delegate(input.campaignStep ?? [], calls),
    company: delegate(input.company ?? [], calls),
  } as unknown as AnalyticsContext['prisma']
  const context: AnalyticsContext = {
    prisma,
    now: () => NOW,
    actorResolver: { resolve: async () => ({ tenantId: 'tenant-a', userId: 'user-a', role: 'sales' }) },
  }
  return { context, calls }
}

async function get(context: AnalyticsContext, range = '30d') {
  const response = await handleAnalyticsRequest(new Request(`http://localhost/api/v1/analytics/overview?range=${range}`), context)
  expect(response.status).toBe(200)
  return await response.json() as {
    funnel: Array<{ key: string; value: number; rateFromPrev: number | null }>
    previousFunnel: Array<{ key: string; value: number }>
    channels: Array<{ key: string; reached: number; opened: number; replied: number; inquiry: number; openRate: number | null; replyRate: number | null; inquiryRate: number | null; firstResponseMinutes: number | null }>
    markets: Array<{ country: string; inquiries: number; reached: number; replied: number; replyRate: number | null }>
    trend: Array<{ date: string; deal: number }>
    loop: { eventCount: number }
  }
}

describe('analytics overview aggregation', () => {
  it('returns zero or empty database-backed values for an empty tenant', async () => {
    const { context } = contextFor()
    const body = await get(context)
    expect(body.funnel.every((stage) => stage.value === 0)).toBe(true)
    expect(body.previousFunnel.every((stage) => stage.value === 0)).toBe(true)
    expect(body.channels.every((channel) => channel.reached === 0)).toBe(true)
    expect(body.markets).toEqual([])
    expect(body.trend).toEqual([])
    expect(body.loop.eventCount).toBe(0)
  })

  it('changes the UI contract when a tenant-scoped Deal and event are added', async () => {
    const at = new Date('2026-08-20T10:00:00.000Z')
    const deals: Array<Record<string, unknown>> = []
    const interactions: Array<Record<string, unknown>> = []
    const { context } = contextFor({ deal: deals, interactionEvent: interactions })
    expect((await get(context)).funnel.at(-1)?.value).toBe(0)
    deals.push({ tenantId: 'tenant-a', leadId: 'lead-a', status: 'won', closedAt: at })
    interactions.push({ tenantId: 'tenant-a', id: 'event-a', leadId: 'lead-a', channel: 'email', type: 'replied', createdAt: at })
    const body = await get(context)
    expect(body.funnel.at(-1)?.value).toBe(1)
    expect(body.trend).toEqual([{ date: '2026-08-20', label: '08-20', reached: 0, opened: 0, replied: 1, inquiry: 0, deal: 1 }])
    expect(body.loop.eventCount).toBe(1)
  })

  it('applies tenantId to every database query and fails closed on query errors', async () => {
    const { context, calls } = contextFor()
    await get(context)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((call) => call.where?.tenantId === 'tenant-a')).toBe(true)

    const failing = contextFor()
    failing.context.prisma.lead.findMany = async () => { throw new Error('db offline') }
    const response = await handleAnalyticsRequest(new Request('http://localhost/api/v1/analytics/overview'), failing.context)
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ ok: false, error: { message: '数据暂不可用，请稍后重试。' } })
  })

  it.each([
    ['7d', ['2026-09-05']],
    ['30d', ['2026-08-20', '2026-09-05']],
    ['90d', ['2026-08-20', '2026-09-05']],
  ])('uses the selected %s window for trend rows', async (range, expectedDates) => {
    const { context } = contextFor({ interactionEvent: [
      { tenantId: 'tenant-a', id: 'old', leadId: 'lead-old', channel: 'email', type: 'opened', createdAt: new Date('2026-08-20T10:00:00Z') },
      { tenantId: 'tenant-a', id: 'current', leadId: 'lead-current', channel: 'email', type: 'opened', createdAt: new Date('2026-09-05T10:00:00Z') },
    ] })

    const body = await get(context, range)

    expect(body.trend.map(({ date }) => date)).toEqual(expectedDates)
  })

  it('keeps actual old-customer events while computing rates from same-cohort Lead sets', async () => {
    const current = new Date('2026-09-05T10:30:00Z')
    const old = new Date('2026-06-01T10:00:00Z')
    const { context } = contextFor({
      lead: [
        { tenantId: 'tenant-a', id: 'lead-a', companyId: 'company-a', createdAt: old, verificationStatus: 'verified' },
        { tenantId: 'tenant-a', id: 'lead-old', companyId: 'company-old', createdAt: old, verificationStatus: 'verified' },
      ],
      company: [
        { tenantId: 'tenant-a', id: 'company-a', country: 'Germany' },
        { tenantId: 'tenant-a', id: 'company-old', country: '德国' },
      ],
      campaign: [{ tenantId: 'tenant-a', id: 'campaign-a', channel: 'email' }],
      campaignStep: [{ tenantId: 'tenant-a', id: 'step-linkedin', campaignId: 'campaign-a', channel: 'linkedin' }],
      sendJob: [{ tenantId: 'tenant-a', status: 'sent', campaignId: 'campaign-a', stepId: 'step-linkedin', leadId: 'lead-a', updatedAt: current }],
      interactionEvent: [
        { tenantId: 'tenant-a', id: 'open-a', leadId: 'lead-a', channel: 'linkedin', type: 'opened', createdAt: current },
        { tenantId: 'tenant-a', id: 'reply-a-1', leadId: 'lead-a', channel: 'linkedin', type: 'replied', createdAt: current },
        { tenantId: 'tenant-a', id: 'reply-a-2', leadId: 'lead-a', channel: 'linkedin', type: 'replied', createdAt: current },
      ],
      conversation: [{
        tenantId: 'tenant-a', id: 'conversation-old', leadId: 'lead-old', channel: 'email',
        intent: '询盘', salesCategory: 'qualified_prospect', updatedAt: old,
      }],
      message: [
        { tenantId: 'tenant-a', conversationId: 'conversation-old', direction: 'outgoing', status: 'draft-suggested', createdAt: new Date('2026-09-05T09:00:00Z'), sentAt: null },
        { tenantId: 'tenant-a', conversationId: 'conversation-old', direction: 'outgoing', status: 'sent', createdAt: new Date('2026-09-05T10:00:00Z'), sentAt: new Date('2026-09-05T10:00:00Z') },
        { tenantId: 'tenant-a', conversationId: 'conversation-old', direction: 'incoming', status: 'received', createdAt: current, receivedAt: current },
        { tenantId: 'tenant-a', conversationId: 'conversation-old', direction: 'incoming', status: 'received', createdAt: new Date('2026-09-05T11:00:00Z'), receivedAt: new Date('2026-09-05T11:00:00Z') },
      ],
    })

    const body = await get(context)
    const replied = body.funnel.find(({ key }) => key === 'replied')!
    const inquiry = body.funnel.find(({ key }) => key === 'inquiry')!
    expect(replied).toMatchObject({ value: 2, rateFromPrev: 100 })
    expect(inquiry).toMatchObject({ value: 1, rateFromPrev: 50 })

    const linkedin = body.channels.find(({ key }) => key === 'linkedin')!
    expect(linkedin).toMatchObject({ reached: 1, opened: 1, replied: 1, openRate: 100, replyRate: 100 })
    const email = body.channels.find(({ key }) => key === 'email')!
    expect(email).toMatchObject({ reached: 0, replied: 1, inquiry: 1, replyRate: null, inquiryRate: null, firstResponseMinutes: 30 })
    expect(body.markets).toContainEqual(expect.objectContaining({ country: 'Germany', reached: 1, replied: 2, inquiries: 1, replyRate: 100 }))
  })

  it('keeps an unknown-country send in event totals without inventing a market', async () => {
    const current = new Date('2026-09-05T10:30:00Z')
    const { context } = contextFor({
      lead: [{ tenantId: 'tenant-a', id: 'lead-unknown', companyId: 'company-unknown', createdAt: new Date('2026-01-01T00:00:00Z') }],
      company: [{ tenantId: 'tenant-a', id: 'company-unknown', country: 'Europe' }],
      campaignStep: [{ tenantId: 'tenant-a', id: 'step-email', channel: 'email' }],
      sendJob: [{ tenantId: 'tenant-a', status: 'sent', stepId: 'step-email', leadId: 'lead-unknown', updatedAt: current }],
    })

    const body = await get(context)

    expect(body.funnel.find(({ key }) => key === 'reached')?.value).toBe(1)
    expect(body.markets).toEqual([])
  })
})
