import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Req, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import type { Request } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { BillingAdminService } from './billing-admin.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

const adjustSchema = z.object({
  entitlementKey: z.string().min(1),
  periodKey: z.string().min(1),
  delta: z.number().int().refine((n) => n !== 0, 'delta must be non-zero'),
  reason: z.string().min(1).max(240),
}).strict()

const changePlanSchema = z.object({
  planKey: z.enum(['free', 'pro', 'team', 'enterprise']),
}).strict()

const uuidSchema = z.string().uuid()

const createTenantSchema = z.object({
  tenantName: z.string().min(1).max(160),
  tenantSlug: z.string().regex(/^[a-z0-9-]{2,63}$/u),
  planKey: z.enum(['free', 'pro', 'team', 'enterprise']),
  adminEmail: z.string().email(),
  adminDisplayName: z.string().min(1),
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

  @Post('tenants')
  async createTenant(@Req() req: AuthRequest, @Body() body: unknown) {
    const parsed = createTenantSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.createTenant({
      actorId: req.auth.actorId,
      requestId: req.requestId,
      ...parsed.data,
    })
  }

  @Get('billing-intents')
  async listBillingIntents() {
    return { intents: await this.service.listBillingIntents() }
  }

  @Post('billing-intents/:id/approve')
  async approveBillingIntent(@Req() req: AuthRequest, @Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.approveBillingIntent(id, req.auth.actorId, req.requestId)
  }

  @Post('billing-intents/:id/reject')
  async rejectBillingIntent(@Req() req: AuthRequest, @Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.rejectBillingIntent(id, req.auth.actorId)
  }
}
