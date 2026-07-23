import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { generateTextRequestSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { ContentGenerationService } from './content-generation.service.js'

type AuthRequest = Request & { auth: AuthContext; requestId: string }

@Controller('content')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('content.manage')
export class ContentGenerationController {
  constructor(@Inject(ContentGenerationService) private readonly service: ContentGenerationService) {}

  @Post('generate-text')
  @HttpCode(202)
  async generateText(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = generateTextRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const result = await this.service.generate(req.auth, req.requestId, idempotencyKey, parsed.data)
    if (result.replayed) response.setHeader('Idempotency-Replayed', 'true')
    if (result.headers?.location) response.setHeader('Location', result.headers.location)
    return result.body
  }
}
