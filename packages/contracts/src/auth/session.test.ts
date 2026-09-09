import { describe, expect, it } from 'vitest'
import { MeResponseSchema } from './session.js'

const session = {
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'member@example.com',
    displayName: '客户姓名',
    locale: 'zh-CN',
  },
  tenant: {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'customer-workspace',
    name: '客户公司',
    timezone: 'Asia/Shanghai',
    locale: 'zh-CN',
    accountManagerName: null,
    accountManagerEmail: null,
  },
  membership: { id: '33333333-3333-4333-8333-333333333333', roles: ['sales'] },
  permissions: ['content.read'],
  entitlements: [],
  sessionExpiresAt: '2026-10-09T00:00:00.000Z',
}

describe('current session subscription contract', () => {
  it.each(['enterprise', 'customer-custom-plan'])('retains plan key %s alongside the original name and expiry', (planKey) => {
    const response = {
      ...session,
      subscription: { planKey, planName: '企业版 · 客户名称', endsAt: '2026-12-31T00:00:00.000Z' },
    }

    expect(MeResponseSchema.parse(response)).toEqual(response)
  })

  it('continues to accept older subscriptions without a plan key', () => {
    const response = { ...session, subscription: { planName: '企业版', endsAt: null } }
    expect(MeResponseSchema.parse(response)).toEqual(response)
  })

  it('continues to accept sessions without a subscription', () => {
    const response = { ...session, subscription: null }
    expect(MeResponseSchema.parse(response)).toEqual(response)
  })

  it.each([null, 123])('rejects a supplied non-string plan key: %s', (planKey) => {
    expect(MeResponseSchema.safeParse({
      ...session,
      subscription: { planKey, planName: '企业版', endsAt: null },
    }).success).toBe(false)
  })
})
