import { BadRequestException, Body, Controller, Get, Inject, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { createMemberRequestSchema, updateMemberRequestSchema } from '@aivoya/contracts'
import type { Request } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { MembersService } from './members.service.js'
import { InvitesService } from './invites.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

@Controller('members')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('member.read')
export class MembersController {
  constructor(
    @Inject(MembersService) private readonly service: MembersService,
    @Inject(InvitesService) private readonly invites: InvitesService,
  ) {}

  @Get() list(@Req() req: AuthRequest) {
    return this.service.list(req.auth, req.requestId)
  }

  @Post() @requirePermission('member.manage')
  create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.create(req.auth, req.requestId, parse(createMemberRequestSchema, body))
  }

  @Patch(':id') @requirePermission('member.manage')
  update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.update(req.auth, req.requestId, parseUuid(id), parse(updateMemberRequestSchema, body))
  }

  // Admin-initiated password reset: preserve the member's role, revoke their old sessions,
  // and hand the admin a fresh accept-invite link the member uses to set a new password.
  @Post(':id/reset-password') @requirePermission('member.manage')
  async resetPassword(@Req() req: AuthRequest, @Param('id') id: string) {
    const membershipId = parseUuid(id)
    const ctx = await this.service.prepareReset(req.auth, req.requestId, membershipId)
    return this.invites.createInvite({
      tenantId: req.auth.tenantId,
      actorId: req.auth.actorId,
      requestId: req.requestId,
      input: { email: ctx.email, displayName: ctx.displayName, isAdmin: ctx.isAdmin, functions: ctx.functions },
    })
  }
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  return result.data
}

function parseUuid(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  }
  return value
}
