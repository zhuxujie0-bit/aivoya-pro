import { BadRequestException, Body, Controller, Delete, Get, Headers, Inject, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import { approveAssetRequestSchema, createFolderRequestSchema, listQuerySchema, updateFolderRequestSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import { z } from 'zod'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { AssetFoldersService } from './asset-folders.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }
const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true').optional()
const folderListQuerySchema = listQuerySchema.extend({
  parentId: z.preprocess((value) => value === 'null' ? null : value, z.string().uuid().nullable().optional()),
  includeArchived: booleanQuery,
}).strict()

@Controller('asset-folders')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
export class AssetFoldersController {
  constructor(@Inject(AssetFoldersService) private readonly service: AssetFoldersService) {}

  @Get() @requirePermission('content.read')
  list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.list(req.auth, req.requestId, parse(folderListQuerySchema, query))
  }

  @Post() @requirePermission('content.manage')
  async create(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    return respond(res, await this.service.create(req.auth, req.requestId, key, parse(createFolderRequestSchema, body)))
  }

  @Patch(':id') @requirePermission('content.manage')
  async update(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.update(
      req.auth, req.requestId, key, parseUuid(id), parse(updateFolderRequestSchema, body),
    ))
  }

  @Delete(':id') @requirePermission('content.manage')
  async archive(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: unknown) {
    return respond(res, await this.service.archive(
      req.auth, req.requestId, key, parseUuid(id), parse(approveAssetRequestSchema, body),
    ))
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
