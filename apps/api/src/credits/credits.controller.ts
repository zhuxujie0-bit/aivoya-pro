import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { CreditSpendRequestSchema, type CreditSpendResponse } from '@aivoya/contracts'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { CreditSpendService } from './credit-spend.service.js'
import { InvalidIdempotencyKeyError } from './credit-spend-operation-key.js'

interface AuthRequest {
  auth: import('../auth/auth-context.js').AuthContext
  requestId: string
}

/**
 * 桌面端扣费入口。
 *
 * **不挂 @requirePermission**：扣的是调用方自己租户的额度，任何登录成员都该能为自己的
 * 动作付费；要求额外权限只会让没勾到对应功能的成员在桌面端莫名失败。
 * 会话与租户仍然强制（SessionAuthGuard + TenantGuard），跨租户不可能。
 */
@Controller('credits')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard)
export class CreditsController {
  constructor(@Inject(CreditSpendService) private readonly service: CreditSpendService) {}

  @Post('spend')
  @HttpCode(HttpStatus.OK)
  async spend(
    @Req() req: AuthRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ): Promise<CreditSpendResponse> {
    // 幂等键是必需的，不给就拒。少了它，一次网络重试就是又扣一次钱——
    // 与其让调用方在不知情的情况下重复付费，不如在入口明确要求。
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED' })
    }
    const parsed = CreditSpendRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      return await this.service.spend(req.auth, req.requestId, idempotencyKey, parsed.data)
    } catch (error) {
      if (error instanceof InvalidIdempotencyKeyError) {
        throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_INVALID' })
      }
      throw error
    }
  }
}
