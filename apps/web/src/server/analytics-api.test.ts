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
    company: delegate(input.company ?? [], calls),
  } as unknown as AnalyticsContext['prisma']
  const context: AnalyticsContext = {
    prisma,
    now: () => NOW,
    actorResolver: { resolve: async () => ({ tenantId: 'tenant-a', userId: 'user-a', role: 'sales' }) },
  }
  return { context, calls }
}

async function get(context: AnalyticsContext) {
  const response = await handleAnalyticsRequest(new Request('http://localhost/api/v1/analytics/overview?range=30d'), context)
  expect(response.status).toBe(200)
  return await response.json() as {
    funnel: Array<{ key: string; value: number }>
    previousFunnel: Array<{ key: string; value: number }>
    channels: Array<{ reached: number }>
    markets: Array<{ country: string; inquiries: number }>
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
})
