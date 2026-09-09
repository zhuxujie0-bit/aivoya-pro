import { Controller, Headers, HttpCode, Inject, Param, Post, Req } from '@nestjs/common'
import type { Request } from 'express'

import { PaymentsService } from './payments.service.js'

/**
 * Public payment webhook (no session guard — mirrors invite-accept.controller). Real Alipay/WeChat
 * callbacks land here; signature verification happens inside the provider via the raw request body
 * (captured in bootstrap.ts). Always 200s so providers don't retry-storm; failures are logged.
 */
@Controller()
export class PaymentsWebhookController {
  constructor(@Inject(PaymentsService) private readonly service: PaymentsService) {}

  @Post('payments/webhook/:provider')
  @HttpCode(200)
  async webhook(
    @Param('provider') _provider: string,
    @Req() req: Request & { rawBody?: Buffer },
    @Headers() headers: Record<string, string | undefined>,
  ): Promise<{ ok: true }> {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? {})
    try {
      await this.service.handleWebhook(raw, headers)
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('payment webhook error:', error)
    }
    return { ok: true }
  }
}
