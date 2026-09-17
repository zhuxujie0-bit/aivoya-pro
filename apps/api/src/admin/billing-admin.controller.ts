import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import { createInviteRequestSchema, createMemberRequestSchema, updateMemberRequestSchema } from '@aivoya/contracts'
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

const seatLimitSchema = z.object({
  seatLimit: z.number().int().min(1).max(100000).nullable(),
}).strict()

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

  /* ---- cross-tenant user management ---- */

  @Get('tenants/:tenantId/members')
  async listMembers(@Req() req: AuthRequest, @Param('tenantId') tenantId: string) {
    this.requireUuid(tenantId)
    return this.service.listMembers(tenantId, req.auth.actorId, req.requestId)
  }

  @Post('tenants/:tenantId/members')
  async createMember(@Req() req: AuthRequest, @Param('tenantId') tenantId: string, @Body() body: unknown) {
    this.requireUuid(tenantId)
    const parsed = createMemberRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.createMember(tenantId, req.auth.actorId, req.requestId, parsed.data)
  }

  @Patch('tenants/:tenantId/members/:membershipId')
  async updateMember(
    @Req() req: AuthRequest,
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: unknown,
  ) {
    this.requireUuid(tenantId)
    this.requireUuid(membershipId)
    const parsed = updateMemberRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.updateMember(tenantId, req.auth.actorId, req.requestId, membershipId, parsed.data)
  }

  @Delete('tenants/:tenantId/members/:membershipId')
  async removeMember(
    @Req() req: AuthRequest,
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
  ) {
    this.requireUuid(tenantId)
    this.requireUuid(membershipId)
    return this.service.removeMember(tenantId, req.auth.actorId, req.requestId, membershipId)
  }

  @Post('tenants/:tenantId/members/:membershipId/reset-password')
  async resetMemberPassword(
    @Req() req: AuthRequest,
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
  ) {
    this.requireUuid(tenantId)
    this.requireUuid(membershipId)
    return this.service.resetMemberPassword(tenantId, req.auth.actorId, req.requestId, membershipId)
  }

  @Post('tenants/:tenantId/seat-limit')
  async setSeatLimit(@Req() req: AuthRequest, @Param('tenantId') tenantId: string, @Body() body: unknown) {
    this.requireUuid(tenantId)
    const parsed = seatLimitSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.setSeatLimit(tenantId, req.auth.actorId, req.requestId, parsed.data.seatLimit)
  }

  @Post('tenants/:tenantId/invites')
  async createInvite(@Req() req: AuthRequest, @Param('tenantId') tenantId: string, @Body() body: unknown) {
    this.requireUuid(tenantId)
    const parsed = createInviteRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.createMemberInvite(tenantId, req.auth.actorId, req.requestId, parsed.data)
  }

  @Delete('tenants/:tenantId/invites/:inviteId')
  async revokeInvite(
    @Req() req: AuthRequest,
    @Param('tenantId') tenantId: string,
    @Param('inviteId') inviteId: string,
  ) {
    this.requireUuid(tenantId)
    this.requireUuid(inviteId)
    return this.service.revokeMemberInvite(tenantId, inviteId, req.auth.actorId, req.requestId)
  }

  private requireUuid(value: string): void {
    if (!uuidSchema.safeParse(value).success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  }

  @Get('payments')
  async listPayments() {
    return { payments: await this.service.listPayments() }
  }

  /** Purchase orders in a window (default: last 30 days) for the revenue dashboard. */
  @Get('revenue-summary')
  async revenueSummary(@Query('from') from?: string, @Query('to') to?: string) {
    const to_ = to ? new Date(to) : new Date()
    const from_ = from ? new Date(from) : new Date(to_.getTime() - 30 * 24 * 60 * 60 * 1000)
    if (Number.isNaN(from_.getTime()) || Number.isNaN(to_.getTime()) || from_ >= to_) {
      throw new BadRequestException('invalid date range')
    }
    const fromIso = from_.toISOString()
    const toIso = to_.toISOString()
    return { from: fromIso, to: toIso, orders: await this.service.getRevenueOrders(fromIso, toIso) }
  }

  @Post('payments/:id/mark-paid')
  async markPaymentPaid(@Param('id') id: string) {
    this.requireUuid(id)
    return this.service.markPaymentPaid(id)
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
