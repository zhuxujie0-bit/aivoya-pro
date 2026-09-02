import { BadRequestException, Body, Controller, Delete, Get, Header, Headers, HttpCode, Inject, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import { attachProductFileRequestSchema, createProductRequestSchema, listQuerySchema, updateProductRequestSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { productEvidenceParseRequestSchema, ProductsService } from './products.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

@Controller('products')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('product.read')
export class ProductsController {
  constructor(@Inject(ProductsService) private readonly service: ProductsService) {}

  @Get() list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.list(req.auth, req.requestId, parse(listQuerySchema, query))
  }
  @Post() @requirePermission('product.manage')
  async create(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    const result = await this.service.create(req.auth, req.requestId, key, parse(createProductRequestSchema, body))
    headers(res, result); return result.body
  }
  @Get(':id') get(@Req() req: AuthRequest, @Param('id') id: string) { return this.service.get(req.auth, req.requestId, parseUuid(id)) }
  @Patch(':id') @requirePermission('product.manage')
  async update(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    const result = await this.service.update(req.auth, req.requestId, key, parseUuid(id), parse(updateProductRequestSchema, body))
    headers(res, result); return result.body
  }
  @Delete(':id') @requirePermission('product.manage')
  async archive(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string) {
    const result = await this.service.archive(req.auth, req.requestId, key, parseUuid(id))
    headers(res, result); return result.body
  }
  @Get(':id/files') listFiles(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    return this.service.listFiles(req.auth, req.requestId, parseUuid(id), parse(listQuerySchema, query))
  }
  @Get(':id/parse-jobs') @Header('Cache-Control', 'no-store')
  listParseJobs(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    return this.service.listParseJobs(req.auth, req.requestId, parseUuid(id), parse(listQuerySchema, query))
  }
  @Get(':id/parse-jobs/:jobId/evidence-assets/:assetSha256/content')
  async getEvidenceAsset(
    @Req() req: AuthRequest,
    @Res() res: Response,
    @Param('id') id: string,
    @Param('jobId') jobId: string,
    @Param('assetSha256') assetSha256: string,
  ): Promise<void> {
    const file = await this.service.getEvidenceAsset(
      req.auth,
      req.requestId,
      parseUuid(id),
      parseUuid(jobId),
      parseSha256(assetSha256),
      requestSignal(req),
    )
    res.setHeader('Content-Type', file.contentType)
    res.setHeader('Content-Length', String(file.bytes.byteLength))
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Cache-Control', 'private, max-age=300, immutable')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.send(Buffer.from(file.bytes))
  }
  @Post(':id/files') @requirePermission('product.manage')
  async attach(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    const result = await this.service.attach(req.auth, req.requestId, key, parseUuid(id), parse(attachProductFileRequestSchema, body))
    headers(res, result); return result.body
  }
  @Delete(':id/files/:fileId') @requirePermission('product.manage')
  async removeFile(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Param('fileId') fileId: string) {
    const result = await this.service.removeFile(req.auth, req.requestId, key, parseUuid(id), parseUuid(fileId))
    headers(res, result); return result.body
  }
  @Post(':id/files/:fileId/parse') @requirePermission('product.manage')
  @HttpCode(202)
  async parseFile(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Param('fileId') fileId: string,
    @Body() body: unknown = {}) {
    const result = await this.service.parse(
      req.auth,
      req.requestId,
      key,
      parseUuid(id),
      parseUuid(fileId),
      parse(productEvidenceParseRequestSchema, body),
    )
    headers(res, result); return result.body
  }
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  return result.data
}
function headers(response: Response, result: { replayed: boolean; headers?: { location?: string } }) {
  if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
  if (result.headers?.location) response.setHeader('Location', result.headers.location)
}

function parseUuid(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  }
  return value
}

function parseSha256(value: string): string {
  if (!/^[a-f0-9]{64}$/u.test(value)) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
  return value
}

function requestSignal(request: Request): AbortSignal {
  const controller = new AbortController()
  if (request.aborted) controller.abort()
  else request.once('aborted', () => controller.abort())
  return controller.signal
}
