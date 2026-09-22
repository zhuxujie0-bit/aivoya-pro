import {
  Body,
  BadRequestException,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common'
import { DevLoginRequestSchema } from '@aivoya/contracts'
import { requestContextStore } from '@aivoya/observability'
import type { Request, Response } from 'express'
import { sessionCookieName, sessionCookieOptions } from '../session-cookie.js'
import { DevLoginService } from './dev-login.service.js'
import { resolveClientIp } from '../client-ip.js'

@Controller()
export class DevLoginController {
  constructor(
    @Inject(DevLoginService)
    private readonly devLoginService: DevLoginService,
  ) {}

  @Post('dev/login')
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
    const issued = await this.devLoginService.login(input, {
      requestId: requestContextStore.require().requestId,
      ipAddress: resolveClientIp(request),
      userAgent: request.header('user-agent'),
    })
    response.cookie(
      sessionCookieName(secure),
      issued.token,
      sessionCookieOptions(secure, input.remember),
    )
  }
}
