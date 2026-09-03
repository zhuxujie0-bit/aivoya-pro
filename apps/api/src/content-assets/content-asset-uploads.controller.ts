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
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UseGuards,
  UnsupportedMediaTypeException,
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
import { UploadsService } from '../uploads/uploads.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }
const contentAssetImageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maxContentAssetImageBytes = 60n * 1024n * 1024n

@Controller('content-assets/uploads')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('content.manage')
export class ContentAssetUploadsController {
  constructor(@Inject(UploadsService) private readonly uploads: UploadsService) {}

  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = createUploadRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    if (!contentAssetImageMimeTypes.has(parsed.data.declaredMimeType.toLowerCase())) {
      throw new UnsupportedMediaTypeException({ code: 'CONTENT_ASSET_IMAGE_TYPE_UNSUPPORTED' })
    }
    if (BigInt(parsed.data.size) > maxContentAssetImageBytes) {
      throw new PayloadTooLargeException({ code: 'CONTENT_ASSET_IMAGE_TOO_LARGE' })
    }
    const result = await this.uploads.create(
      request.auth,
      request.requestId,
      idempotencyKey,
      parsed.data,
      requestSignal(request),
      'CONTENT_ASSET_WORKFLOW',
    )
    applyReplayHeader(response, result.replayed)
    response.setHeader('Location', `/api/v1/content-assets/uploads/${result.body.uploadId}`)
    return result.body
  }

  @Post(':id/parts')
  @HttpCode(200)
  signParts(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = signUploadPartsRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.uploads.signParts(
      request.auth,
      request.requestId,
      id,
      parsed.data.partNumbers,
      requestSignal(request),
      'CONTENT_ASSET_WORKFLOW',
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
    const result = await this.uploads.complete(
      request.auth,
      request.requestId,
      idempotencyKey,
      id,
      parsed.data,
      requestSignal(request),
      'CONTENT_ASSET_WORKFLOW',
    )
    applyReplayHeader(response, result.replayed)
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
    const result = await this.uploads.abort(
      request.auth,
      request.requestId,
      idempotencyKey,
      id,
      requestSignal(request),
      'CONTENT_ASSET_WORKFLOW',
    )
    applyReplayHeader(response, result.replayed)
    return result.body
  }

  @Get(':id')
  get(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.uploads.get(
      request.auth,
      request.requestId,
      id,
      'CONTENT_ASSET_WORKFLOW',
    )
  }
}

function requestSignal(request: Request): AbortSignal {
  const controller = new AbortController()
  if (request.aborted) controller.abort()
  else request.once('aborted', () => controller.abort())
  return controller.signal
}

function applyReplayHeader(response: Response, replayed: boolean): void {
  if (replayed) response.setHeader('Idempotency-Replayed', 'true')
}
