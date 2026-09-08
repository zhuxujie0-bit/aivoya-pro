import type { CreateBillingIntentRequest } from '@aivoya/contracts/billing/intents'

const localSubmissionErrors = new WeakSet<Error>()

/** Identifies this client's own fallback without matching arbitrary Error.message text. */
export function isBillingIntentSubmissionError(error: unknown): boolean {
  return error instanceof Error && localSubmissionErrors.has(error)
}

/**
 * 记录一条计费「意向」(billing intent)——加购(topup)或升级(upgrade)。
 * 意向进入运营收件箱待客户经理审批开通；此处不涉及任何支付。
 * 非 2xx 时抛出带中文提示的 Error，供调用方 toast.error 展示。
 */
export async function createBillingIntent(input: CreateBillingIntentRequest): Promise<void> {
  const res = await fetch('/api/v1/me/billing-intent', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const error = new Error('提交失败，请稍后重试或联系客户经理')
    localSubmissionErrors.add(error)
    throw error
  }
}
