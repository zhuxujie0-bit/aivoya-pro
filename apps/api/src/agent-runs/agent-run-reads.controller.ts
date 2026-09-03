import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { agentRunListQuerySchema } from '@aivoya/contracts'
import type { Request } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { AgentRunReadsService } from './agent-run-reads.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('agent-runs')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('job.read')
export class AgentRunReadsController {
  constructor(@Inject(AgentRunReadsService) private readonly reads: AgentRunReadsService) {}

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary(@Req() request: AuthenticatedRequest) {
    return this.reads.summary(request.auth, request.requestId)
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = agentRunListQuerySchema.safeParse(query)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.reads.list(request.auth, request.requestId, parsed.data)
  }
}
