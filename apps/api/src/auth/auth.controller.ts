import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Req, Res, UseGuards } from '@nestjs/common'
import {
  AuthHumanVerificationRequestSchema,
  AuthLoginIntentRequestSchema,
  AuthLoginRequestSchema,
  createBillingIntentRequestSchema,
  type AuthLoginIntentResponse,
  type AuthHumanVerificationResponse,
  type MeResponse,
} from '@aivoya/contracts'
import { requestContextStore } from '@aivoya/observability'
import type { Request, Response } from 'express'
import { BillingIntentService } from './billing-intent.service.js'
import { CurrentPrincipal } from './current-principal.decorator.js'
import { MeService } from './me.service.js'
import { extractSessionToken } from './session-cookie.extractor.js'
import { sessionCookieName, sessionCookieOptions } from './session-cookie.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import type { SessionPrincipal } from './session-principal.js'
import { SessionService } from './session.service.js'
import { PasswordLoginService } from './password-login.service.js'
import { AuthLoginAbuseService } from './auth-login-abuse.service.js'
import { AuthHumanVerificationService } from './auth-human-verification.service.js'
import {
  extractTrustedDeviceToken,
  trustedDeviceCookieName,
  trustedDeviceCookieOptions,
} from './trusted-device-cookie.js'
import { challengeRequiredForDevicePosture } from './login-challenge-policy.js'

@Controller()
export class AuthController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MeService) private readonly me: MeService,
    @Inject(BillingIntentService) private readonly billingIntent: BillingIntentService,
    @Inject(PasswordLoginService) private readonly passwordLogin: PasswordLoginService,
    @Inject(AuthLoginAbuseService) private readonly abuse: AuthLoginAbuseService,
    @Inject(AuthHumanVerificationService) private readonly humanVerification: AuthHumanVerificationService,
  ) {}

  @Post('auth/login-intent')
  @HttpCode(HttpStatus.OK)
  async loginIntent(@Body() body: unknown, @Req() request: Request): Promise<AuthLoginIntentResponse> {
    const parsed = AuthLoginIntentRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const input = parsed.data
    const subject = { normalizedEmail: input.email, ipAddress: request.ip }
    const riskRequiresVerification = await this.abuse.requiresHumanVerification(subject)
    const challengeRequired = riskRequiresVerification || challengeRequiredForDevicePosture(input.remember)
    if (!challengeRequired) return { challengeRequired: false }
    return {
      challengeRequired: true,
      challengeId: await this.humanVerification.issueChallenge(subject),
    }
  }

  @Post('auth/human-verification')
  @HttpCode(HttpStatus.OK)
  async completeHumanVerification(
    @Body() body: unknown,
    @Req() request: Request,
  ): Promise<AuthHumanVerificationResponse> {
    const parsed = AuthHumanVerificationRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    return this.humanVerification.completeChallenge({
      normalizedEmail: parsed.data.email,
      challengeId: parsed.data.challengeId,
      ipAddress: request.ip,
    })
  }

  @Post('auth/login')
  @HttpCode(204)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const parsed = AuthLoginRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const input = parsed.data
    const secure = request.secure
    const issued = await this.passwordLogin.login(input, {
      requestId: requestContextStore.require().requestId,
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
      trustedDeviceToken: extractTrustedDeviceToken(request),
    })
    response.cookie(
      sessionCookieName(secure),
      issued.token,
      sessionCookieOptions(secure, input.remember),
    )
    if (issued.trustedDeviceToken) {
      response.cookie(
        trustedDeviceCookieName(secure),
        issued.trustedDeviceToken,
        trustedDeviceCookieOptions(secure),
      )
    }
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

  @Post('me/billing-intent')
  @UseGuards(SessionAuthGuard)
  async createBillingIntent(
    @CurrentPrincipal() principal: SessionPrincipal,
    @Body() body: unknown,
  ): Promise<{ ok: true; id: string }> {
    const parsed = createBillingIntentRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const { id } = await this.billingIntent.create(principal, parsed.data)
    return { ok: true, id }
  }
}
