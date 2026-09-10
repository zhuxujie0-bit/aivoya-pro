import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PaymentsService } from './payments.service.js'
import type { SessionPrincipal } from '../auth/session-principal.js'

// Isolate the provisioning side-effect — we only assert the guard logic + that provisioning is
// invoked against the admin connection with the Free plan.
const fulfillment = vi.hoisted(() => ({ fulfillPurchase: vi.fn() }))
vi.mock('../billing/fulfillment.js', () => ({ fulfillPurchase: fulfillment.fulfillPurchase }))

const ADMIN_URL = 'postgresql://admin@localhost/db'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'

function makePrincipal(permissions: string[]): SessionPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    tenantId: TENANT_ID,
    membershipId: '33333333-3333-4333-8333-333333333333',
    sessionId: '44444444-4444-4444-8444-444444444444',
    email: 'admin@example.com',
    displayName: 'Admin',
    locale: 'zh-CN',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    tenantTimezone: 'Asia/Shanghai',
    tenantLocale: 'zh-CN',
    roles: ['owner'],
    permissions: permissions as unknown as SessionPrincipal['permissions'],
    expiresAt: new Date('2026-10-09T00:00:00.000Z'),
  }
}

function service(): PaymentsService {
  return new PaymentsService('postgresql://app@localhost/db', ADMIN_URL, 'mock')
}

describe('PaymentsService.switchToFreePlan', () => {
  beforeEach(() => vi.resetAllMocks())

  it('applies the Free plan org-wide for an admin (via the admin connection)', async () => {
    const result = await service().switchToFreePlan(makePrincipal(['member.manage']), 'free')
    expect(result).toEqual({ planKey: 'free' })
    expect(fulfillment.fulfillPurchase).toHaveBeenCalledExactlyOnceWith(
      ADMIN_URL,
      expect.objectContaining({ tenantId: TENANT_ID, kind: 'plan', planKey: 'free', quantity: 1 }),
    )
  })

  it('rejects a non-admin (403) and never provisions', async () => {
    await expect(service().switchToFreePlan(makePrincipal(['content.read']), 'free')).rejects.toBeInstanceOf(ForbiddenException)
    expect(fulfillment.fulfillPurchase).not.toHaveBeenCalled()
  })

  it('rejects a non-free plan (400) — paid plans must go through checkout', async () => {
    await expect(service().switchToFreePlan(makePrincipal(['member.manage']), 'pro')).rejects.toBeInstanceOf(BadRequestException)
    expect(fulfillment.fulfillPurchase).not.toHaveBeenCalled()
  })
})
