/**
 * 自助切换套餐。当前仅支持切到「免费版」——免费版是 ¥0 的降级，无需支付。
 * 计划归属于整个租户（组织），所以一次切换对全体成员即时生效。
 * 仅管理员（member.manage）可调用；后端会拒绝非管理员与非免费套餐。
 * 非 2xx 时抛出 Error，供调用方 toast.error 展示。
 */
export async function switchToFreePlan(): Promise<void> {
  const res = await fetch('/api/v1/me/plan', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ planKey: 'free' }),
  })
  if (!res.ok) throw new Error('PLAN_SWITCH_FAILED')
}
