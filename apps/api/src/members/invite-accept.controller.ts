import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common'
import { acceptInviteRequestSchema, type InvitePreview } from '@aivoya/contracts'
import { requestContextStore } from '@aivoya/observability'
import type { Request, Response } from 'express'
import { sessionCookieName, sessionCookieOptions } from '../auth/session-cookie.js'
import { InviteAcceptService } from './invite-accept.service.js'

/**
 * Public invite preview + accept. No session guard (mirrors auth login routes):
 *  - GET  /api/v1/invites/:token/preview
 *  - POST /api/v1/auth/accept-invite  (sets the session cookie exactly like login)
 */
@Controller()
export class InviteAcceptController {
  constructor(@Inject(InviteAcceptService) private readonly service: InviteAcceptService) {}

  @Get('invites/:token/preview')
  preview(@Param('token') token: string): Promise<InvitePreview> {
    return this.service.preview(token)
  }

  @Post('auth/accept-invite')
  @HttpCode(204)
  async accept(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const parsed = acceptInviteRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const secure = request.secure
    const { sessionToken, remember } = await this.service.accept(
      parsed.data,
      requestContextStore.require().requestId,
    )
    response.cookie(sessionCookieName(secure), sessionToken, sessionCookieOptions(secure, remember))
  }
}
