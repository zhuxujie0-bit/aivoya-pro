import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { createInviteRequestSchema } from '@aivoya/contracts'
import type { Request } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { InvitesService } from './invites.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

/**
 * Mounted as its own controller at `members/invites` so a literal `invites` subpath never
 * collides with the members `PATCH /members/:id` uuid route. Routes here proxy under
 * /api/v1/members/invites.
 */
@Controller('members/invites')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('member.read')
export class InvitesController {
  constructor(@Inject(InvitesService) private readonly service: InvitesService) {}

  @Get() list(@Req() req: AuthRequest) {
    return this.service
      .listPending(req.auth.tenantId, req.auth.actorId, req.requestId)
      .then((invites) => ({ invites }))
  }

  @Post() @requirePermission('member.manage')
  create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.createInvite({
      tenantId: req.auth.tenantId,
      actorId: req.auth.actorId,
      requestId: req.requestId,
      input: parse(createInviteRequestSchema, body),
    })
  }

  @Delete(':id') @requirePermission('member.manage') @HttpCode(204)
  async revoke(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.service.revoke(req.auth.tenantId, parseUuid(id), req.auth.actorId, req.requestId)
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
