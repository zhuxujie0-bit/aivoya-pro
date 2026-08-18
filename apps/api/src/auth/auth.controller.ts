import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common'
import { DevLoginRequestSchema, type MeResponse } from '@aivoya/contracts'
import { requestContextStore } from '@aivoya/observability'
import type { Request, Response } from 'express'
import { CurrentPrincipal } from './current-principal.decorator.js'
import { MeService } from './me.service.js'
import { extractSessionToken } from './session-cookie.extractor.js'
import { sessionCookieName, sessionCookieOptions } from './session-cookie.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import type { SessionPrincipal } from './session-principal.js'
import { SessionService } from './session.service.js'
import { DevLoginService } from './dev/dev-login.service.js'

@Controller()
export class AuthController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MeService) private readonly me: MeService,
    @Inject(DevLoginService) private readonly passwordLogin: DevLoginService,
  ) {}

  @Post('auth/login')
  @HttpCode(204)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const parsed = DevLoginRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const input = parsed.data
    const secure = request.secure
    const issued = await this.passwordLogin.login(input, {
      requestId: requestContextStore.require().requestId,
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
    })
    response.cookie(
      sessionCookieName(secure),
      issued.token,
      sessionCookieOptions(secure, input.remember),
    )
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const token = extractSessionToken(request)
    if (token) await this.sessions.logout(token)
    response.clearCookie('aivoya_session', { httpOnly: true, sameSite: 'lax', path: '/' })
    response.clearCookie('__Host-aivoya_session', { httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
  }

  @Get('me')
  @UseGuards(SessionAuthGuard)
  meResponse(@CurrentPrincipal() principal: SessionPrincipal): Promise<MeResponse> {
    return this.me.getCurrentUser(principal)
  }
}
