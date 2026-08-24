import { BadRequestException, Body, Controller, Get, Headers, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import {
  LeadImportCommitRequestSchema,
  LeadImportPreviewRequestSchema,
  LeadListQuerySchema,
} from '@aivoya/contracts'
import type { Request, Response } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { LeadsService } from './leads.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('leads')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('lead.read')
export class LeadsController {
  constructor(@Inject(LeadsService) private readonly leads: LeadsService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    return this.leads.list(request.auth, request.requestId, parse(LeadListQuerySchema, query))
  }

  @Get(':id')
  get(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.leads.get(request.auth, request.requestId, uuid(id))
  }

  @Post('imports/preview')
  @requirePermission('lead.manage')
  async preview(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
  ) {
    const result = await this.leads.preview(
      request.auth, request.requestId, key, parse(LeadImportPreviewRequestSchema, body),
    )
    replayHeader(response, result.replayed)
    return result.body
  }

  @Post('imports/:batchId/commit')
  @requirePermission('lead.manage')
  async commit(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') key: string | undefined,
    @Param('batchId') batchId: string,
    @Body() body: unknown,
  ) {
    const result = await this.leads.commit(
      request.auth, request.requestId, key, uuid(batchId),
      parse(LeadImportCommitRequestSchema, body),
    )
    replayHeader(response, result.replayed)
    return result.body
  }
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  return result.data
}

function uuid(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  }
  return value
}

function replayHeader(response: Response, replayed: boolean): void {
  if (replayed) response.setHeader('Idempotency-Replayed', 'true')
}
