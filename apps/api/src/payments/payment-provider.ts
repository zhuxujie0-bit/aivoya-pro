/**
 * Payment provider port (pluggable). `mock` renders a placeholder QR so the whole checkout flow is
 * testable before merchant accounts exist; the live Alipay/WeChat implementations are fail-closed
 * stubs (throw NOT_CONFIGURED) until credentials are wired — mirrors the everify/image-port idiom.
 * Selected by the PAYMENTS_PROVIDER env var (default 'mock').
 */

export type PaymentMethod = 'alipay' | 'wechat'
export type PaymentProviderMode = 'mock' | 'live'

export class PaymentProviderError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
    this.name = 'PaymentProviderError'
  }
}

export interface CreateChargeInput {
  chargeId: string
  method: PaymentMethod
  amountRmb: number
  subject: string
}
export interface CreateChargeResult {
  /** String encoded into the QR the customer scans (a real code_url in live mode). */
  qrContent: string
  /** Provider-side reference used to correlate the webhook back to this charge. */
  providerRef: string
  expiresAt: Date
}
export interface WebhookResult {
  providerRef: string
  paid: boolean
}

export interface PaymentProvider {
  readonly mode: PaymentProviderMode
  createCharge(input: CreateChargeInput): Promise<CreateChargeResult>
  verifyWebhook(rawBody: string, headers: Record<string, string | undefined>): WebhookResult
}

class MockPaymentProvider implements PaymentProvider {
  readonly mode = 'mock' as const
  async createCharge(input: CreateChargeInput): Promise<CreateChargeResult> {
    return {
      qrContent: `aivoya-pay://mock/${input.method}/${input.chargeId}?amt=${input.amountRmb}`,
      providerRef: `mock_${input.chargeId}`,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    }
  }
  verifyWebhook(): WebhookResult {
    // Mock mode has no real webhook — payment is confirmed via the simulate endpoint.
    throw new PaymentProviderError('MOCK_PROVIDER_HAS_NO_WEBHOOK')
  }
}

/** Live placeholder: swap for real Alipay (RSA2) / WeChat Pay V3 once credentials exist. */
class UnconfiguredLiveProvider implements PaymentProvider {
  readonly mode = 'live' as const
  async createCharge(): Promise<CreateChargeResult> {
    throw new PaymentProviderError('LIVE_PAYMENTS_NOT_CONFIGURED')
  }
  verifyWebhook(): WebhookResult {
    throw new PaymentProviderError('LIVE_PAYMENTS_NOT_CONFIGURED')
  }
}

export function createPaymentProvider(mode: PaymentProviderMode): PaymentProvider {
  return mode === 'live' ? new UnconfiguredLiveProvider() : new MockPaymentProvider()
}
