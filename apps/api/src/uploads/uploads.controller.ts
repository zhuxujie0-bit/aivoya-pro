import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import {
  completeUploadRequestSchema,
  createUploadRequestSchema,
  signUploadPartsRequestSchema,
} from '@aivoya/contracts'
import type { Request, Response } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { UploadsService } from './uploads.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('uploads')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('product.manage')
export class UploadsController {
  constructor(@Inject(UploadsService) private readonly service: UploadsService) {}

  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = createUploadRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const result = await this.service.create(
      request.auth,
      request.requestId,
      idempotencyKey,
      parsed.data,
      requestSignal(request),
      'GENERIC',
    )
    applyIdempotencyHeaders(response, result)
    return result.body
  }

  @Post(':id/parts')
  @HttpCode(200)
  signParts(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    const parsed = signUploadPartsRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.signParts(
      request.auth,
      request.requestId,
      id,
      parsed.data.partNumbers,
      requestSignal(request),
      'GENERIC',
    )
  }

  @Post(':id/complete')
  @HttpCode(200)
  async complete(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = completeUploadRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const result = await this.service.complete(
      request.auth,
      request.requestId,
      idempotencyKey,
      id,
      parsed.data,
      requestSignal(request),
      'GENERIC',
    )
    applyIdempotencyHeaders(response, result)
    return result.body
  }

  @Delete(':id')
  @HttpCode(204)
  async abort(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Param('id') id: string,
  ) {
    const result = await this.service.abort(
      request.auth,
      request.requestId,
      idempotencyKey,
      id,
      requestSignal(request),
      'GENERIC',
    )
    applyIdempotencyHeaders(response, result)
    return result.body
  }

  @Get(':id')
  get(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.get(request.auth, request.requestId, id, 'GENERIC')
  }
}

function requestSignal(request: Request): AbortSignal {
  const controller = new AbortController()
  if (request.aborted) controller.abort()
  else request.once('aborted', () => controller.abort())
  return controller.signal
}

function applyIdempotencyHeaders(response: Response, result: { replayed: boolean; headers?: { location?: string } }): void {
  if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
  if (result.headers?.location) response.setHeader('Location', result.headers.location)
}
