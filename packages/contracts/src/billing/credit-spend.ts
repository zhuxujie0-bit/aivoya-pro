import { z } from 'zod'
import { CREDIT_KEYS } from '../pricing/catalog.js'

/**
 * 桌面端直接扣费的请求契约。
 *
 * 为什么需要它：其余扣费端点（/leads/{id}/verify、/leads/{id}/contacts/refresh …）
 * **全部绑 web 侧的 lead id**，而桌面端解锁的是尚未导入 web 线索池的 MCP 线索、拿不到那个 id。
 * 于是「桌面端解锁一次邮箱 → 扣 1 个 lead.enrich」这件事用现有端点做不到。
 * 这个端点补的就是这个缺口：不绑任何业务实体，只认「租户 + 额度键 + 数量 + 幂等键」。
 *
 * 它是「扣费内嵌业务动作」这条原则的**有意例外**——桌面端的解锁动作发生在服务端之外，
 * 服务端无从把扣费嵌进去。例外仅限于此，web 侧的新功能仍应把扣费嵌在业务里。
 */

/** 允许桌面端扣的额度键：限定在可购买的六个计量器内，不接受任意字符串。 */
export const CreditSpendRequestSchema = z.object({
  key: z.enum(CREDIT_KEYS),
  /** 一次扣多少。上限 100 是防呆——桌面端目前每次只扣 1。 */
  amount: z.number().int().min(1).max(100).default(1),
  /** 审计用途，写进台账的 reason 字段。 */
  reason: z.string().min(1).max(240).optional(),
})

export type CreditSpendRequest = z.infer<typeof CreditSpendRequestSchema>

export interface CreditSpendResponse {
  ok: true
  /** 扣完之后还剩多少可用：limit − used − reserved。 */
  remaining: number
  /**
   * 这次调用是否命中了幂等重放（没有真正再扣一次）。
   * 调用方据此区分「刚扣掉」与「之前已经扣过」，不必自己猜。
   */
  replayed: boolean
}
