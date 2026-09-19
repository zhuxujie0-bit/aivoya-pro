import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import {
  adjustTenantCredit,
  assignPlanToTenant,
  BillingIntentError,
  createTenantWithRoles,
  getPaymentOrders,
  listBillingIntents,
  listPayments,
  listTenantsWithBilling,
  markPaymentPaidById,
  resolveBillingIntent,
  TenantProvisionError,
  type AdjustCreditResult,
  type AssignPlanResult,
  type PaymentOrderRow,
  type PaymentView,
  type TenantBillingView,
} from '@aivoya/database'
import type {
  BillingIntentView,
  CreateInviteRequest,
  CreateMemberRequest,
  UpdateMemberRequest,
} from '@aivoya/contracts'
import { PACKS } from '@aivoya/contracts/pricing/catalog'

import { fulfillPurchase } from '../billing/fulfillment.js'
import { InvitesService } from '../members/invites.service.js'
import { MembersService } from '../members/members.service.js'

/** Connection string for cross-tenant billing admin. In production this must be a
 * BYPASSRLS-capable role (the cross-tenant tenant list can't be read under normal RLS);
 * locally the dev superuser connection works. */
export const BILLING_ADMIN_DATABASE_URL = Symbol('BILLING_ADMIN_DATABASE_URL')

export type AdminAdjustInput = Readonly<{
  tenantId: string
  entitlementKey: string
  periodKey: string
  delta: number
  reason: string
}>

export type CreateTenantInput = Readonly<{
  actorId: string
  requestId: string
  tenantName: string
  tenantSlug: string
  planKey: string
  adminEmail: string
  adminDisplayName: string
}>

@Injectable()
export class BillingAdminService {
  constructor(
    @Inject(BILLING_ADMIN_DATABASE_URL) private readonly databaseUrl: string,
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(MembersService) private readonly members: MembersService,
  ) {}

  /* ---- cross-tenant user management (operator console) ---- */

  /** A target tenant's members, seat usage, and pending invites. */
  async listMembers(tenantId: string, actorId: string, requestId: string) {
    const [data, invites] = await Promise.all([
      this.members.adminList(tenantId, actorId, requestId),
      this.invites.listPending(tenantId, actorId, requestId),
    ])
    return { members: data.members, seats: data.seats, invites }
  }

  createMember(tenantId: string, actorId: string, requestId: string, body: CreateMemberRequest) {
    return this.members.adminCreate(tenantId, actorId, requestId, body)
  }

  updateMember(
    tenantId: string,
    actorId: string,
    requestId: string,
    membershipId: string,
    body: UpdateMemberRequest,
  ) {
    return this.members.adminUpdate(tenantId, actorId, requestId, membershipId, body)
  }

  removeMember(tenantId: string, actorId: string, requestId: string, membershipId: string) {
    return this.members.adminRemove(tenantId, actorId, requestId, membershipId)
  }

  /** Prepare a reset, then hand back a fresh accept-invite link the member uses to set a new password. */
  async resetMemberPassword(
    tenantId: string,
    actorId: string,
    requestId: string,
    membershipId: string,
  ) {
    const ctx = await this.members.adminPrepareReset(tenantId, actorId, requestId, membershipId)
    return this.invites.createInvite({
      tenantId,
      actorId,
      requestId,
      input: { email: ctx.email, displayName: ctx.displayName, isAdmin: ctx.isAdmin, functions: ctx.functions },
    })
  }

  setSeatLimit(tenantId: string, actorId: string, requestId: string, seatLimit: number | null) {
    return this.members.adminSetSeatLimit(tenantId, actorId, requestId, seatLimit)
  }

  /** Create an invite (link) for a target tenant — returns the one-time acceptUrl. */
  createMemberInvite(tenantId: string, actorId: string, requestId: string, input: CreateInviteRequest) {
    return this.invites.createInvite({ tenantId, actorId, requestId, input })
  }

  revokeMemberInvite(tenantId: string, inviteId: string, actorId: string, requestId: string) {
    return this.invites.revoke(tenantId, inviteId, actorId, requestId).then(() => ({ ok: true as const }))
  }

  listTenants(): Promise<TenantBillingView[]> {
    return listTenantsWithBilling(this.databaseUrl)
  }

  /** Cross-tenant payments (operator visibility). */
  listPayments(): Promise<PaymentView[]> {
    return listPayments(this.databaseUrl, {})
  }

  /** Cross-tenant purchase orders in a window, for the revenue dashboard. */
  getRevenueOrders(from: string, to: string): Promise<PaymentOrderRow[]> {
    return getPaymentOrders(this.databaseUrl, { from, to })
  }

  /** Manually mark a pending payment paid (mock/interim fallback) and provision it. */
  async markPaymentPaid(paymentId: string): Promise<{ ok: true }> {
    const paid = await markPaymentPaidById(this.databaseUrl, paymentId, new Date().toISOString())
    if (paid) {
      await fulfillPurchase(this.databaseUrl, {
        tenantId: paid.tenantId,
        kind: paid.kind,
        planKey: paid.planKey,
        packId: paid.packId,
        quantity: paid.quantity,
        reason: `payment:${paid.id}`,
      })
    }
    return { ok: true }
  }

  adjustCredit(input: AdminAdjustInput): Promise<AdjustCreditResult> {
    return adjustTenantCredit(this.databaseUrl, { ...input, now: new Date().toISOString() })
  }

  changePlan(tenantId: string, planKey: string): Promise<AssignPlanResult> {
    return assignPlanToTenant(this.databaseUrl, { tenantId, planKey, now: new Date().toISOString() })
  }

  /** Operator inbox: pending purchase/upgrade intents across all tenants. */
  listBillingIntents(): Promise<BillingIntentView[]> {
    return listBillingIntents(this.databaseUrl, { pendingOnly: true })
  }

  /** Approve a pending intent, then fulfill it (top-up credit or plan upgrade). */
  async approveBillingIntent(id: string, actorId: string, _requestId: string): Promise<{ ok: true }> {
    const now = new Date().toISOString()
    let row
    try {
      row = await resolveBillingIntent(this.databaseUrl, {
        intentId: id,
        status: 'approved',
        resolvedById: actorId,
        now,
      })
    } catch (error) {
      if (error instanceof BillingIntentError && error.code === 'INTENT_NOT_FOUND_OR_RESOLVED') {
        throw new ConflictException({ code: 'INTENT_NOT_FOUND_OR_RESOLVED' })
      }
      throw error
    }

    if (row.kind === 'topup') {
      const pack = PACKS.find((p) => p.id === row.packId)
      if (pack) {
        await adjustTenantCredit(this.databaseUrl, {
          tenantId: row.tenantId,
          entitlementKey: pack.creditKey,
          periodKey: 'wallet',
          delta: pack.quantity * row.quantity,
          reason: 'billing-intent:' + id,
          now,
        })
      }
    } else if (row.kind === 'upgrade' && row.targetPlanKey) {
      await assignPlanToTenant(this.databaseUrl, {
        tenantId: row.tenantId,
        planKey: row.targetPlanKey,
        now,
      })
    }

    return { ok: true }
  }

  /** Reject a pending intent without any fulfillment. */
  async rejectBillingIntent(id: string, actorId: string): Promise<{ ok: true }> {
    const now = new Date().toISOString()
    try {
      await resolveBillingIntent(this.databaseUrl, {
        intentId: id,
        status: 'rejected',
        resolvedById: actorId,
        now,
      })
    } catch (error) {
      if (error instanceof BillingIntentError && error.code === 'INTENT_NOT_FOUND_OR_RESOLVED') {
        throw new NotFoundException({ code: 'INTENT_NOT_FOUND_OR_RESOLVED' })
      }
      throw error
    }
    return { ok: true }
  }

  /** Provision a brand-new tenant (roles + plan) and issue an admin invite. */
  async createTenant(input: CreateTenantInput) {
    const now = new Date().toISOString()
    let tenant: { tenantId: string; slug: string }
    try {
      tenant = await createTenantWithRoles(this.databaseUrl, {
        tenantName: input.tenantName,
        tenantSlug: input.tenantSlug,
        now,
        requestId: input.requestId,
      })
    } catch (error) {
      if (error instanceof TenantProvisionError && error.code === 'SLUG_IN_USE') {
        throw new ConflictException({ code: 'SLUG_IN_USE' })
      }
      throw error
    }

    await assignPlanToTenant(this.databaseUrl, { tenantId: tenant.tenantId, planKey: input.planKey, now })

    const invite = await this.invites.createInvite({
      tenantId: tenant.tenantId,
      actorId: input.actorId,
      requestId: input.requestId,
      input: { email: input.adminEmail, displayName: input.adminDisplayName, isAdmin: true, functions: [] },
    })

    return {
      tenant: { tenantId: tenant.tenantId, slug: tenant.slug, name: input.tenantName },
      plan: { planKey: input.planKey },
      adminInvite: { acceptUrl: invite.acceptUrl, expiresAt: invite.expiresAt },
    }
  }
}
