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
import { contentAssetGenerationRequestSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import { pipeline } from 'node:stream/promises'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { ContentAssetsService } from './content-assets.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('content-assets')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('content.manage')
export class ContentAssetsController {
  constructor(@Inject(ContentAssetsService) private readonly service: ContentAssetsService) {}

  @Post('generations')
  @HttpCode(202)
  async createGeneration(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = contentAssetGenerationRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const result = await this.service.createJob(
      request.auth,
      request.requestId,
      idempotencyKey,
      parsed.data,
      requestSignal(request),
    )
    response.setHeader('Location', `/api/v1/content-assets/jobs/${result.body.jobId}`)
    if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
    return result.body
  }

  @Get('jobs/:jobId')
  @Header('Cache-Control', 'no-store')
  getJob(@Req() request: AuthenticatedRequest, @Param('jobId') jobId: string) {
    return this.service.getJob(request.auth, request.requestId, jobId, requestSignal(request))
  }

  @Post('jobs/:jobId/cancel')
  @HttpCode(200)
  cancelJob(@Req() request: AuthenticatedRequest, @Param('jobId') jobId: string) {
    return this.service.cancelJob(request.auth, request.requestId, jobId, requestSignal(request))
  }

  @Get('artifacts/:assetId/content')
  @Header('Cache-Control', 'private, max-age=3600')
  async getArtifact(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Param('assetId') assetId: string,
  ): Promise<void> {
    const file = await this.service.getArtifact(
      request.auth,
      request.requestId,
      assetId,
      requestSignal(request),
    )
    response.setHeader('Content-Type', file.mimeType)
    response.setHeader('Content-Length', String(file.bytes.byteLength))
    response.setHeader('Content-Disposition', contentDisposition(file.filename, file.mimeType === 'application/pdf'))
    response.send(Buffer.from(file.bytes))
  }

  @Get('jobs/:jobId/poster/:locale')
  @Header('Cache-Control', 'private, max-age=3600')
  async getPoster(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Param('jobId') jobId: string,
    @Param('locale') locale: string,
  ): Promise<void> {
    const file = await this.service.getPoster(
      request.auth,
      request.requestId,
      jobId,
      locale,
      requestSignal(request),
    )
    response.setHeader('Content-Type', file.mimeType)
    response.setHeader('Content-Length', file.byteSize)
    response.setHeader('Content-Disposition', contentDisposition(file.filename, false))
    await pipeline(file.stream, response)
  }
}

function requestSignal(request: Request): AbortSignal {
  const controller = new AbortController()
  if (request.aborted) controller.abort()
  else request.once('aborted', () => controller.abort())
  return controller.signal
}

function contentDisposition(filename: string, attachment: boolean): string {
  const safeAscii = filename.replace(/[^a-zA-Z0-9._-]/gu, '_').slice(0, 255) || 'content-asset'
  return `${attachment ? 'attachment' : 'inline'}; filename="${safeAscii}"`
}
