import { Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common'
import type { MeResponse } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import { CurrentPrincipal } from './current-principal.decorator.js'
import { MeService } from './me.service.js'
import { extractSessionToken } from './session-cookie.extractor.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import type { SessionPrincipal } from './session-principal.js'
import { SessionService } from './session.service.js'

@Controller()
export class AuthController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MeService) private readonly me: MeService,
  ) {}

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
