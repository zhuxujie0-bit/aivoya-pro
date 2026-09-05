import { BadRequestException, Body, Controller, Get, Inject, Patch, Req, UseGuards } from '@nestjs/common'
import { brandProfileUpdateRequestSchema } from '@aivoya/contracts'
import type { Request } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { BrandProfilesService } from './brand-profiles.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

@Controller('brand-profile')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('content.read')
export class BrandProfilesController {
  constructor(@Inject(BrandProfilesService) private readonly service: BrandProfilesService) {}

  @Get()
  get(@Req() req: AuthRequest) {
    return this.service.get(req.auth, req.requestId)
  }

  @Patch()
  @requirePermission('content.manage')
  update(@Req() req: AuthRequest, @Body() body: unknown) {
    const parsed = brandProfileUpdateRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.update(req.auth, req.requestId, parsed.data)
  }
}
