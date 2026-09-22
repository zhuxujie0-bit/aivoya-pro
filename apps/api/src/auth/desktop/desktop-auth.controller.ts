import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
} from '@nestjs/common'
import {
  DesktopLoginRequestSchema,
  DesktopLogoutRequestSchema,
  DesktopRefreshRequestSchema,
  type DesktopSessionResponse,
} from '@aivoya/contracts'
import type { Request } from 'express'
import { DesktopAuthService, type DesktopAuthMetadata } from './desktop-auth.service.js'
import { resolveClientIp } from '../client-ip.js'

@Controller('auth/desktop')
export class DesktopAuthController {
  constructor(@Inject(DesktopAuthService) private readonly desktopAuth: DesktopAuthService) {}

  @Post('login')
  login(@Body() body: unknown, @Req() request: Request): Promise<DesktopSessionResponse> {
    const parsed = DesktopLoginRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.desktopAuth.login(parsed.data, metadata(request))
  }

  @Post('refresh')
  refresh(@Body() body: unknown, @Req() request: Request): Promise<DesktopSessionResponse> {
    const parsed = DesktopRefreshRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.desktopAuth.refresh(parsed.data.refreshToken, metadata(request))
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: unknown): Promise<void> {
    const parsed = DesktopLogoutRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    await this.desktopAuth.logout(parsed.data.refreshToken)
  }
}

function metadata(request: Request): DesktopAuthMetadata {
  return { ipAddress: resolveClientIp(request), userAgent: request.header('user-agent') }
}
