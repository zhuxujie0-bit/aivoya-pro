import { MeResponseSchema } from '@aivoya/contracts'
import { requestContextStore, type RequestContext } from '@aivoya/observability'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MeService } from './me.service.js'
import type { SessionPrincipal } from './session-principal.js'

const database = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
  membership: { findFirst: vi.fn() },
  tenantSubscription: { findFirst: vi.fn() },
}))

vi.mock('@aivoya/database', () => ({ withTenantTransaction: database.withTenantTransaction }))

const principal: SessionPrincipal = {
  userId: '11111111-1111-4111-8111-111111111111',
  tenantId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333',
  sessionId: '44444444-4444-4444-8444-444444444444',
  email: 'member@example.com',
  displayName: '客户姓名',
  locale: 'zh-CN',
  tenantSlug: 'customer-workspace',
  tenantName: '客户公司',
  tenantTimezone: 'Asia/Shanghai',
  tenantLocale: 'zh-CN',
  roles: ['sales'],
  permissions: ['content.read'],
  expiresAt: new Date('2026-10-09T00:00:00.000Z'),
}

const context: RequestContext = {
  requestId: '55555555-5555-4555-8555-555555555555',
  traceId: '66666666-6666-4666-8666-666666666666',
  source: 'api',
  actorId: principal.userId,
  tenantId: principal.tenantId,
  membershipId: principal.membershipId,
  sessionId: principal.sessionId,
  permissions: principal.permissions,
}

function currentUser() {
  return requestContextStore.run(context, () => new MeService().getCurrentUser(principal))
}

beforeEach(() => {
  vi.resetAllMocks()
  database.withTenantTransaction.mockImplementation(async (_context: unknown, run: (tx: typeof database) => unknown) => run(database))
  database.membership.findFirst.mockResolvedValue({
    id: principal.membershipId,
    tenant: {
      id: principal.tenantId,
      slug: principal.tenantSlug,
      name: principal.tenantName,
      timezone: principal.tenantTimezone,
      locale: principal.tenantLocale,
      accountManagerName: null,
      accountManagerEmail: null,
    },
  })
  database.tenantSubscription.findFirst.mockResolvedValue(null)
})

describe('MeService subscription projection', () => {
  it.each([
    { planKey: 'enterprise', planName: '企业版', endsAt: null },
    { planKey: 'customer-custom-plan', planName: '企业版 · 客户专属', endsAt: new Date('2026-12-31T00:00:00.000Z') },
  ])('returns persisted plan key $planKey without deriving it from its display name', async ({ planKey, planName, endsAt }) => {
    database.tenantSubscription.findFirst.mockResolvedValue({
      endsAt,
      plan: {
        key: planKey,
        name: planName,
        planEntitlements: [
          { entitlementKey: 'content.generate', enabled: true, entitlement: { kind: 'FEATURE' } },
          { entitlementKey: 'content.jobs', enabled: true, entitlement: { kind: 'QUOTA' } },
        ],
      },
      quotaBuckets: [{ entitlementKey: 'content.jobs', limitValue: 10n, usedValue: 2n, reservedValue: 3n }],
    })

    const response = await currentUser()

    expect(response.subscription).toEqual({ planKey, planName, endsAt: endsAt?.toISOString() ?? null })
    expect(MeResponseSchema.parse(response)).toEqual(response)
    expect(response.membership.roles).toEqual(principal.roles)
    expect(response.permissions).toEqual(principal.permissions)
    expect(response.entitlements).toEqual([
      { key: 'content.generate', kind: 'FEATURE', enabled: true, limit: null, used: null, reserved: null },
      { key: 'content.jobs', kind: 'QUOTA', enabled: true, limit: '10', used: '2', reserved: '3' },
    ])
    expect(database.withTenantTransaction).toHaveBeenCalledExactlyOnceWith({
      tenantId: principal.tenantId, actorId: principal.userId, requestId: context.requestId,
    }, expect.any(Function))
    expect(database.tenantSubscription.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ tenantId: principal.tenantId, status: 'ACTIVE' }),
    }))
  })

  it('sums the current-month and wallet buckets and ignores stale prior-period buckets', async () => {
    // Regression: /me used to collapse all period buckets by key and surface the oldest
    // zero-usage one, so billing meters always read used=0 once a tenant had >1 period bucket.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-15T00:00:00.000Z'))
    try {
      database.tenantSubscription.findFirst.mockResolvedValue({
        endsAt: null,
        plan: {
          key: 'team',
          name: '团队版',
          planEntitlements: [
            { entitlementKey: 'lead.search', enabled: true, entitlement: { kind: 'QUOTA' } },
          ],
        },
        quotaBuckets: [
          // stale prior month — must be ignored (this is the bucket the old Map surfaced)
          { entitlementKey: 'lead.search', periodKey: '2026-08', limitValue: 600n, usedValue: 0n, reservedValue: 0n },
          // current month — the real usage the gate charged
          { entitlementKey: 'lead.search', periodKey: '2026-09', limitValue: 600n, usedValue: 137n, reservedValue: 5n },
          // non-expiring wallet top-up — added to the month allowance
          { entitlementKey: 'lead.search', periodKey: 'wallet', limitValue: 100n, usedValue: 20n, reservedValue: 0n },
        ],
      })

      const response = await currentUser()

      expect(response.entitlements).toEqual([
        { key: 'lead.search', kind: 'QUOTA', enabled: true, limit: '700', used: '157', reserved: '5' },
      ])
      expect(MeResponseSchema.parse(response)).toEqual(response)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the subscription null and entitlements empty when no current subscription exists', async () => {
    const response = await currentUser()
    expect(response.subscription).toBeNull()
    expect(response.entitlements).toEqual([])
    expect(MeResponseSchema.parse(response)).toEqual(response)
  })

  it('rejects missing active membership before reading subscription data', async () => {
    database.membership.findFirst.mockResolvedValue(null)
    await expect(currentUser()).rejects.toMatchObject({ response: { code: 'AUTH_REQUIRED' } })
    expect(database.tenantSubscription.findFirst).not.toHaveBeenCalled()
  })
})
