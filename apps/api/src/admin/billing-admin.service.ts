import { Inject, Injectable } from '@nestjs/common'
import {
  adjustTenantCredit,
  assignPlanToTenant,
  listTenantsWithBilling,
  type AdjustCreditResult,
  type AssignPlanResult,
  type TenantBillingView,
} from '@aivoya/database'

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

@Injectable()
export class BillingAdminService {
  constructor(@Inject(BILLING_ADMIN_DATABASE_URL) private readonly databaseUrl: string) {}

  listTenants(): Promise<TenantBillingView[]> {
    return listTenantsWithBilling(this.databaseUrl)
  }

  adjustCredit(input: AdminAdjustInput): Promise<AdjustCreditResult> {
    return adjustTenantCredit(this.databaseUrl, { ...input, now: new Date().toISOString() })
  }

  changePlan(tenantId: string, planKey: string): Promise<AssignPlanResult> {
    return assignPlanToTenant(this.databaseUrl, { tenantId, planKey, now: new Date().toISOString() })
  }
}
