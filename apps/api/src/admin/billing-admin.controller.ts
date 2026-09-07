import { BadRequestException, Body, Controller, Get, Inject, Param, Post, UseGuards } from '@nestjs/common'
import { z } from 'zod'

import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { BillingAdminService } from './billing-admin.service.js'

const adjustSchema = z.object({
  entitlementKey: z.string().min(1),
  periodKey: z.string().min(1),
  delta: z.number().int().refine((n) => n !== 0, 'delta must be non-zero'),
  reason: z.string().min(1).max(240),
}).strict()

const changePlanSchema = z.object({
  planKey: z.enum(['free', 'pro', 'team', 'enterprise']),
}).strict()

/** Internal operator console API. Cross-tenant billing administration, gated to staff. */
@Controller('admin')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('system.admin')
export class BillingAdminController {
  constructor(@Inject(BillingAdminService) private readonly service: BillingAdminService) {}

  @Get('tenants')
  async listTenants() {
    return { tenants: await this.service.listTenants() }
  }

  @Post('tenants/:tenantId/credits/adjust')
  async adjustCredit(@Param('tenantId') tenantId: string, @Body() body: unknown) {
    const parsed = adjustSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.adjustCredit({ tenantId, ...parsed.data })
  }

  @Post('tenants/:tenantId/plan')
  async changePlan(@Param('tenantId') tenantId: string, @Body() body: unknown) {
    const parsed = changePlanSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.changePlan(tenantId, parsed.data.planKey)
  }
}
