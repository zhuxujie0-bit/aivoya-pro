import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import { listQuerySchema, optimisticCommandRequestSchema, reviseKnowledgeRequestSchema, rollbackKnowledgeRequestSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import { z } from 'zod'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { KnowledgeService } from './knowledge.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }
const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true').optional()
const knowledgeListQuerySchema = listQuerySchema.extend({
  includeDoubted: booleanQuery,
  includeDeleted: booleanQuery,
}).strict()

@Controller()
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
export class KnowledgeController {
  constructor(@Inject(KnowledgeService) private readonly service: KnowledgeService) {}

  @Get('products/:productId/knowledge') @requirePermission('product.read')
  list(@Req() req: AuthRequest, @Param('productId') productId: string, @Query() query: unknown) {
    return this.service.list(req.auth, req.requestId, parseUuid(productId), parse(knowledgeListQuerySchema, query))
  }

  @Get('knowledge/:id') @requirePermission('product.read')
  get(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.get(req.auth, req.requestId, parseUuid(id))
  }

  @Get('knowledge/:id/versions') @requirePermission('product.read')
  history(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    return this.service.history(req.auth, req.requestId, parseUuid(id), parse(listQuerySchema, query))
  }

  @Patch('knowledge/:id') @requirePermission('product.manage')
  async revise(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.revise(req.auth, req.requestId, key, parseUuid(id), parse(reviseKnowledgeRequestSchema, body)))
  }

  @Post('knowledge/:id/doubt') @requirePermission('product.manage')
  @HttpCode(200)
  async doubt(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.doubt(req.auth, req.requestId, key, parseUuid(id), parse(optimisticCommandRequestSchema, body)))
  }

  @Delete('knowledge/:id') @requirePermission('product.manage')
  async delete(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.delete(req.auth, req.requestId, key, parseUuid(id), parse(optimisticCommandRequestSchema, body)))
  }

  @Post('knowledge/:id/restore') @requirePermission('product.manage')
  @HttpCode(200)
  async restore(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.restore(req.auth, req.requestId, key, parseUuid(id), parse(optimisticCommandRequestSchema, body)))
  }

  @Post('knowledge/:id/rollback') @requirePermission('product.manage')
  @HttpCode(200)
  async rollback(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.rollback(req.auth, req.requestId, key, parseUuid(id), parse(rollbackKnowledgeRequestSchema, body)))
  }
}

function respond(response: Response, result: { replayed: boolean; body: unknown }) {
  if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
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
