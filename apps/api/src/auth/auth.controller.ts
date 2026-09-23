import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Inject, Logger, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common'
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
import { extractSessionToken, sessionCookieNamesFor } from './session-cookie.extractor.js'
import {
  internalSessionCookieName,
  internalSessionCookieOptions,
  sessionCookieName,
  sessionCookieOptions,
} from './session-cookie.js'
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
import { resolveClientIp } from './client-ip.js'

@Controller()
export class AuthController {
  private readonly logger = new Logger(AuthController.name)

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
    const subject = { normalizedEmail: input.email, ipAddress: resolveClientIp(request) }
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
      ipAddress: resolveClientIp(request),
    })
  }

  /**
   * 登录成功后**连同 /me 快照一起返回**，调用方不必再跑一趟。
   *
   * 起因是生产上「验证通过后迟迟进不去」：登录链路是 human-verification → login → me 三个
   * **串行**请求，而实测每个请求在真实网络下约 1 秒（跨境 RTT 占大头，一个返回 400 的
   * 参数校验失败都要 1.8–2.4 秒）。省掉其中一整趟，等待就短掉约四分之一。
   *
   * 这里多出的 sessions.authenticate 是**进程内**调用，和省掉的那次浏览器往返不在一个量级。
   *
   * 响应码从 204 改成 200。调用方按「有 body 就用、没有就回落 /me」处理，
   * 于是新旧前后端可以任意组合——部署期间两边版本不一致也不会登不进去。
   */
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MeResponse> {
    const parsed = AuthLoginRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const input = parsed.data
    const secure = request.secure
    const issued = await this.passwordLogin.login(input, {
      requestId: requestContextStore.require().requestId,
      ipAddress: resolveClientIp(request),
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
    // 刚签发的令牌必然能认证通过；真解析不出来就是会话服务出了问题，
    // 此时不能假装登录成功——Cookie 已经写了，但调用方拿不到可用的工作区快照。
    const principal = await this.sessions.authenticate(issued.token)
    if (!principal) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' })
    return this.me.getCurrentUser(principal)
  }

  /**
   * 内部运营后台专用登录。与客户登录是两个端点，差别是有意的、且只会更严：
   *
   * 1. **强制 remember=false**。它同时达成两件事：不签发 30 天的长会话，以及触发既有的
   *    人机验证策略（challengeRequiredForDevicePosture 就是 `!remember`）。此前内部登录页
   *    硬编码 remember=true，反而**跳过**了客户端必须完成的人机验证——一个能看全部客户账目的
   *    后台，认证强度低于它所保护的产品本身。
   * 2. **在写 Cookie 之前校验 system.admin**。不合格就在同一次请求里撤销刚建立的会话并返回
   *    401，调用方自始至终没拿到过任何可用令牌。此前这道校验在前端：先登录拿到会话、再查
   *    /me、发现不是内部账号才调 logout——中间那段时间浏览器里是有一个有效会话的，而且任何
   *    有效凭据都能在这个入口上建立它。
   * 3. **写内部专用 Cookie**（见 session-cookie.ts），与客户会话不同名、不同有效期。
   *
   * 失败一律用与密码错误相同的错误码，不区分"密码不对"和"密码对但不是内部账号"，
   * 避免把"这个账号存在且密码正确"这一事实透给探测者。
   */
  @Post('auth/internal/login')
  @HttpCode(204)
  async internalLogin(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const parsed = AuthLoginRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException()
    const secure = request.secure
    const issued = await this.passwordLogin.login(
      { ...parsed.data, remember: false },
      {
        requestId: requestContextStore.require().requestId,
        ipAddress: resolveClientIp(request),
        userAgent: request.header('user-agent'),
        trustedDeviceToken: extractTrustedDeviceToken(request),
      },
    )
    const principal = await this.sessions.authenticate(issued.token)
    if (!principal?.permissions.includes('system.admin')) {
      await this.sessions.logout(issued.token)
      // 对外必须和「密码错误」一模一样（防止探测账号是否存在），但这样一来连运维也分不出
      // 「密码错」和「密码对但没有 system.admin」。原因只写进服务器日志，不返回给调用方。
      // 2026-09-23：同一账号在客户端能登录、内部后台却报「邮箱或密码错误」，正是缺这一行无从查起。
      this.logger.warn(`internal login denied: authenticated user ${principal?.userId ?? 'unknown'} lacks system.admin`)
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' })
    }
    response.cookie(
      internalSessionCookieName(secure),
      issued.token,
      internalSessionCookieOptions(secure),
    )
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const token = extractSessionToken(request)
    if (token) await this.sessions.logout(token)
    // 只退出发起请求的那一边。原先这里把客户与内部两组 Cookie 一起清掉——那是为了弥补
    // extractSessionToken「优先取内部」的副作用；其代价是在运营后台点退出，同一浏览器里的
    // 客户工作台也跟着被踢掉。现在两边按请求头各取各的 Cookie，退出也各清各的。
    // （__Host- / __Secure- 前缀的 Cookie 必须带 secure 才能被覆盖删除，两种写法都清。）
    for (const name of sessionCookieNamesFor(request)) {
      response.clearCookie(name, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        ...(name.startsWith('__') ? { secure: true } : {}),
      })
    }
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
