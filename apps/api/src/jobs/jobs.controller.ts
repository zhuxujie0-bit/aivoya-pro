import { BadRequestException, Controller, Get, Header, Inject, Param, Query, Req, UseGuards } from '@nestjs/common'
import { jobListQuerySchema, type JobListResponse, type JobView } from '@aivoya/contracts/jobs'
import type { Request } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { JobsService } from './jobs.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

@Controller('jobs')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('job.read')
export class JobsController {
  constructor(@Inject(JobsService) private readonly service: JobsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: AuthRequest, @Query() query: unknown): Promise<JobListResponse> {
    const parsed = jobListQuerySchema.safeParse(query)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.list(request.auth, request.requestId, parsed.data.limit)
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  get(@Req() request: AuthRequest, @Param('id') id: string): Promise<JobView> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    }
    return this.service.get(request.auth, request.requestId, id)
  }
}
