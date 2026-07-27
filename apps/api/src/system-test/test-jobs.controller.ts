import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { echoJobInputSchema, type JobView } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { TestJobsService } from './test-jobs.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('dev/test-jobs')
@UseGuards(
  SessionAuthGuard,
  AuthenticatedRequestContextGuard,
  TenantGuard,
  PermissionGuard,
)
export class TestJobsController {
  constructor(@Inject(TestJobsService) private readonly service: TestJobsService) {}

  @Post()
  @HttpCode(202)
  @requirePermission('job.create')
  async create(
    @Req() current: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = echoJobInputSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const result = await this.service.create(current.auth, current.requestId, key, parsed.data)
    if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
    if (result.headers?.location) response.setHeader('Location', result.headers.location)
    return result.body
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @requirePermission('job.read')
  get(@Req() current: AuthenticatedRequest, @Param('id') id: string): Promise<JobView> {
    return this.service.get(current.auth, current.requestId, id)
  }
}
