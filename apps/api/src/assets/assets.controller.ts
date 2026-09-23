import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import {
  approveAssetRequestSchema,
  assetDownloadQuerySchema,
  assetListQuerySchema,
  createAssetRequestSchema,
  listQuerySchema,
  restoreAssetRequestSchema,
  updateAssetRequestSchema,
} from '@aivoya/contracts'
import type { Request, Response } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { AssetsService } from './assets.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

@Controller('assets')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
export class AssetsController {
  constructor(@Inject(AssetsService) private readonly service: AssetsService) {}

  @Get() @requirePermission('content.read')
  list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.list(req.auth, req.requestId, parse(assetListQuerySchema, query))
  }

  @Post() @requirePermission('content.manage')
  async create(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    return respond(res, await this.service.create(req.auth, req.requestId, key, parse(createAssetRequestSchema, body)))
  }

  @Get(':id') @requirePermission('content.read')
  get(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.get(req.auth, req.requestId, parseUuid(id))
  }

  @Patch(':id') @requirePermission('content.manage')
  async update(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.update(
      req.auth, req.requestId, key, parseUuid(id), parse(updateAssetRequestSchema, body),
    ))
  }

  @Delete(':id') @requirePermission('content.manage')
  async archive(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.archive(
      req.auth, req.requestId, key, parseUuid(id), parse(approveAssetRequestSchema, body),
    ))
  }

  @Post(':id/restore') @requirePermission('content.manage') @HttpCode(200)
  async restore(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.restore(
      req.auth, req.requestId, key, parseUuid(id), parse(restoreAssetRequestSchema, body),
    ))
  }

  @Get(':id/versions') @requirePermission('content.read')
  history(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    return this.service.history(req.auth, req.requestId, parseUuid(id), parse(listQuerySchema, query))
  }

  @Post(':id/approve') @requirePermission('content.manage') @HttpCode(200)
  async approve(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.approve(
      req.auth, req.requestId, key, parseUuid(id), parse(approveAssetRequestSchema, body),
    ))
  }

  /**
   * 卡片缩略图（480px WebP）。与列表同一档权限：只给看得到列表的人看同一批东西的缩小版。
   *
   * 地址由前端带上 `?v=<版本 id>`：资产出新版本，地址就变；同一个地址的内容永远不变，
   * 所以可以让浏览器永久缓存——第二次打开内容资产页，卡片图一张都不用再下载。
   */
  @Get(':id/thumbnail') @requirePermission('content.read')
  async thumbnail(@Req() req: AuthRequest, @Res() res: Response, @Param('id') id: string) {
    const bytes = await this.service.thumbnail(req.auth, req.requestId, parseUuid(id), requestSignal(req))
    res.setHeader('Content-Type', 'image/webp')
    res.setHeader('Content-Length', String(bytes.byteLength))
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.send(Buffer.from(bytes))
  }

  @Get(':id/download') @requirePermission('content.manage')
  download(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    const { disposition } = parse(assetDownloadQuerySchema, query)
    return this.service.download(req.auth, req.requestId, parseUuid(id), requestSignal(req), disposition)
  }
}

function respond(response: Response, result: { replayed: boolean; body: unknown; headers?: { location?: string } }) {
  if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
  if (result.headers?.location) response.setHeader('Location', result.headers.location)
  return result.body
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  return result.data
}

function parseUuid(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  }
  return value
}

function requestSignal(request: Request): AbortSignal {
  const controller = new AbortController()
  if (request.aborted) controller.abort()
  else request.once('aborted', () => controller.abort())
  return controller.signal
}
