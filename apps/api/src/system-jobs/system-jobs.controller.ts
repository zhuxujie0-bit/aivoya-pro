import { BadRequestException, Body, Controller, Headers, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import type { Request, Response } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { JobRecoveryService } from './job-recovery.service.js'

const retryBodySchema = z.object({ reason: z.string().min(10).max(500) }).strict()
type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('system/jobs')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
export class SystemJobsController {
  constructor(@Inject(JobRecoveryService) private readonly recovery: JobRecoveryService) {}

  @Post(':id/retry')
  @HttpCode(202)
  @requirePermission('job.recover')
  async retry(
    @Req() current: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = retryBodySchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const result = await this.recovery.retry(current.auth, current.requestId, key, id, parsed.data.reason)
    if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
    return result.body
  }
}
