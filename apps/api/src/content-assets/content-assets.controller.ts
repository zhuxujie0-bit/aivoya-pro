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
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { contentAssetGenerationRequestSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import { pipeline } from 'node:stream/promises'
import { renderWebp } from '../assets/asset-thumbnail.js'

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

  /**
   * `?w=960`：返回该宽度的 WebP 预览，给生成弹窗里的「海报预览」用。
   *
   * 生成海报原图 1–2 MB，弹窗里直接放原图时会一行行慢慢画出来（2026-09-23 铭哥真机反馈）。
   * 预览只有约 430 CSS 像素宽，按 2 倍屏给 960 宽已经足够清晰，体积降一个数量级。
   * 「下载 PNG」不带这个参数，仍然拿到原图。宽度只收白名单——它直接决定 CPU 开销。
   */
  @Get('jobs/:jobId/poster/:locale')
  @Header('Cache-Control', 'private, max-age=3600')
  async getPoster(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Param('jobId') jobId: string,
    @Param('locale') locale: string,
    @Query('w') width?: string,
  ): Promise<void> {
    const previewWidth = parsePosterPreviewWidth(width)
    const file = await this.service.getPoster(
      request.auth,
      request.requestId,
      jobId,
      locale,
      requestSignal(request),
    )
    if (previewWidth !== undefined) {
      const chunks: Buffer[] = []
      for await (const chunk of file.stream) chunks.push(Buffer.from(chunk as Uint8Array))
      const preview = await renderWebp(Buffer.concat(chunks), previewWidth, POSTER_PREVIEW_QUALITY)
      response.setHeader('Content-Type', 'image/webp')
      response.setHeader('Content-Length', String(preview.byteLength))
      response.send(Buffer.from(preview))
      return
    }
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

/** 生成弹窗海报预览允许的宽度。只收白名单：宽度直接决定服务端的缩放开销。 */
const POSTER_PREVIEW_WIDTHS: readonly number[] = [960]
/** 预览比卡片缩略图大、会被仔细看，质量给高一点。 */
const POSTER_PREVIEW_QUALITY = 80

function parsePosterPreviewWidth(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const width = Number(value)
  if (!POSTER_PREVIEW_WIDTHS.includes(width)) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  return width
}
