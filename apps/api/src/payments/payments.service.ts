import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common'
import {
  attachProviderRef,
  createPayment,
  getPaymentStatus,
  markPaymentPaidById,
  markPaymentPaidByRef,
} from '@aivoya/database'
import {
  PACKS,
  PLANS,
  PLAN_KEYS,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import type { CheckoutResponse, CreateCheckoutRequest, PaymentStatusResponse } from '@aivoya/contracts'

import type { SessionPrincipal } from '../auth/session-principal.js'
import { fulfillPurchase } from '../billing/fulfillment.js'
import { createPaymentProvider, type PaymentProvider, type PaymentProviderMode } from './payment-provider.js'

/** DI tokens. */
export const PAYMENTS_APP_DATABASE_URL = Symbol('PAYMENTS_APP_DATABASE_URL')
export const PAYMENTS_ADMIN_DATABASE_URL = Symbol('PAYMENTS_ADMIN_DATABASE_URL')
export const PAYMENT_PROVIDER_MODE = Symbol('PAYMENT_PROVIDER_MODE')

@Injectable()
export class PaymentsService {
  private readonly provider: PaymentProvider

  constructor(
    @Inject(PAYMENTS_APP_DATABASE_URL) private readonly appUrl: string,
    @Inject(PAYMENTS_ADMIN_DATABASE_URL) private readonly adminUrl: string,
    @Inject(PAYMENT_PROVIDER_MODE) mode: PaymentProviderMode,
  ) {
    this.provider = createPaymentProvider(mode)
  }

  get providerMode(): PaymentProviderMode {
    return this.provider.mode
  }

  /** Compute the price + subject from the catalog — never trust a client-sent amount. */
  private price(input: CreateCheckoutRequest): { amountRmb: number; subject: string } {
    if (input.kind === 'plan') {
      const key = input.planKey as PlanKey
      if (!(PLAN_KEYS as readonly string[]).includes(key)) throw new BadRequestException({ code: 'UNKNOWN_PLAN' })
      const plan = PLANS[key]
      if (plan.custom) throw new BadRequestException({ code: 'PLAN_NOT_SELF_SERVE' })
      const amountRmb = input.cycle === 'yearly' ? plan.annualRmb : plan.monthlyRmb
      if (amountRmb == null || amountRmb <= 0) throw new BadRequestException({ code: 'PLAN_NOT_PURCHASABLE' })
      return { amountRmb, subject: `Aivoya ${plan.name} · ${input.cycle}` }
    }
    const pack = PACKS.find((p) => p.id === input.packId)
    if (!pack) throw new BadRequestException({ code: 'UNKNOWN_PACK' })
    return { amountRmb: pack.priceRmb * input.quantity, subject: `Aivoya ${pack.label} ×${input.quantity}` }
  }

  async createCheckout(principal: SessionPrincipal, input: CreateCheckoutRequest): Promise<CheckoutResponse> {
    const { amountRmb, subject } = this.price(input)
    const { id } = await createPayment(this.appUrl, {
      tenantId: principal.tenantId,
      actorId: principal.userId,
      kind: input.kind,
      planKey: input.planKey ?? null,
      cycle: input.cycle ?? null,
      packId: input.packId ?? null,
      quantity: input.quantity,
      method: input.method,
      amountRmb,
    })
    const charge = await this.provider.createCharge({ chargeId: id, method: input.method, amountRmb, subject })
    await attachProviderRef(this.appUrl, {
      tenantId: principal.tenantId,
      actorId: principal.userId,
      paymentId: id,
      providerRef: charge.providerRef,
      qrContent: charge.qrContent,
    })
    return { chargeId: id, qrContent: charge.qrContent, amountRmb, method: input.method, simulate: this.provider.mode === 'mock' }
  }

  async getStatus(principal: SessionPrincipal, chargeId: string): Promise<PaymentStatusResponse> {
    const row = await getPaymentStatus(this.appUrl, {
      tenantId: principal.tenantId,
      actorId: principal.userId,
      paymentId: chargeId,
    })
    if (!row) throw new BadRequestException({ code: 'PAYMENT_NOT_FOUND' })
    return { status: row.status }
  }

  /** Mock-only: confirm a payment as if the customer scanned & paid, then provision. */
  async simulatePaid(principal: SessionPrincipal, chargeId: string): Promise<PaymentStatusResponse> {
    if (this.provider.mode !== 'mock') throw new BadRequestException({ code: 'SIMULATE_DISABLED' })
    // Ownership check: getPaymentStatus runs under the caller's tenant RLS context.
    const owned = await getPaymentStatus(this.appUrl, {
      tenantId: principal.tenantId,
      actorId: principal.userId,
      paymentId: chargeId,
    })
    if (!owned) throw new BadRequestException({ code: 'PAYMENT_NOT_FOUND' })
    const paid = await markPaymentPaidById(this.adminUrl, chargeId, new Date().toISOString())
    if (paid) {
      await fulfillPurchase(this.adminUrl, {
        tenantId: paid.tenantId,
        kind: paid.kind,
        planKey: paid.planKey,
        packId: paid.packId,
        quantity: paid.quantity,
        reason: `payment:${paid.id}`,
      })
    }
    return { status: 'paid' }
  }

  /**
   * Self-serve plan switch. Only the FREE plan is allowed here — it is ¥0, so a downgrade needs no
   * payment; paid plans must go through checkout and enterprise through a 客户经理. Applies
   * org-wide because assignPlanToTenant (via fulfillPurchase) rebuilds the tenant's SHARED quota
   * buckets — every member of the org gets the Free plan and limits at once. Existing usage is
   * preserved; only the limits drop. Admin-gated: only members with `member.manage` may change the
   * organization's plan.
   */
  async switchToFreePlan(principal: SessionPrincipal, planKey: string): Promise<{ planKey: PlanKey }> {
    if (!principal.permissions.includes('member.manage')) throw new ForbiddenException({ code: 'FORBIDDEN' })
    if (planKey !== 'free') throw new BadRequestException({ code: 'PLAN_NOT_SELF_SERVE' })
    await fulfillPurchase(this.adminUrl, {
      tenantId: principal.tenantId,
      kind: 'plan',
      planKey: 'free',
      quantity: 1,
      reason: `self-serve-free-downgrade:${principal.userId}`,
    })
    return { planKey: 'free' }
  }

  /** Public webhook path: verify signature, mark paid by provider ref, then provision. */
  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<void> {
    const result = this.provider.verifyWebhook(rawBody, headers)
    if (!result.paid) return
    const paid = await markPaymentPaidByRef(this.adminUrl, result.providerRef, new Date().toISOString())
    if (paid) {
      await fulfillPurchase(this.adminUrl, {
        tenantId: paid.tenantId,
        kind: paid.kind,
        planKey: paid.planKey,
        packId: paid.packId,
        quantity: paid.quantity,
        reason: `payment:${paid.id}`,
      })
    }
  }
}
