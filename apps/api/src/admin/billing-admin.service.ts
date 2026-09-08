import { ConflictException, Inject, Injectable } from '@nestjs/common'
import {
  adjustTenantCredit,
  assignPlanToTenant,
  createTenantWithRoles,
  listTenantsWithBilling,
  TenantProvisionError,
  type AdjustCreditResult,
  type AssignPlanResult,
  type TenantBillingView,
} from '@aivoya/database'

import { InvitesService } from '../members/invites.service.js'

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
  ) {}

  listTenants(): Promise<TenantBillingView[]> {
    return listTenantsWithBilling(this.databaseUrl)
  }

  adjustCredit(input: AdminAdjustInput): Promise<AdjustCreditResult> {
    return adjustTenantCredit(this.databaseUrl, { ...input, now: new Date().toISOString() })
  }

  changePlan(tenantId: string, planKey: string): Promise<AssignPlanResult> {
    return assignPlanToTenant(this.databaseUrl, { tenantId, planKey, now: new Date().toISOString() })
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
