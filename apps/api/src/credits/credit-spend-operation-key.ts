/**
 * 桌面端扣费的 operationKey 构造。
 *
 * **这里藏着一个必须想清楚的语义决定，不要当成拼字符串。**
 *
 * `usage_ledger` 的唯一约束是 `@@unique([tenantId, operationKey])`（schema.prisma:1057），
 * 而月度重置**完全不碰台账**（monthly-quota-reset.ts 只重建 quota_buckets）。
 * 也就是说：operationKey 一旦用过，在这个租户里**永久**有效。
 *
 * 桌面端发来的幂等键是「动作:域名」（如 `unlock-email:example.com`），不含时间。
 * 若直接拿它当 operationKey，后果是**同一个域名这辈子只扣一次**——
 * 今天解锁扣 1，三个月后数据更新了再解锁，命中台账、直接返回、不扣费。
 *
 * 所以这里补上月份分片：同月内重复调用（含重试、双击、断网重发）幂等不重复扣，
 * 跨月重新解锁则重新计费。这与额度按月重置的模型一致。
 *
 * 分片加在服务端而不是要求桌面端改 Idempotency-Key，是因为桌面端 1.0.10 已经发版、
 * 键格式已经固定；在这一侧补，两边都不用再动。
 */

import { createHash } from 'node:crypto'

/** 可以原样写进台账的幂等键：短、且只含这些字符。排查时直接能读出「哪个域名的哪个动作」。 */
const READABLE_KEY = /^[A-Za-z0-9._:@-]{1,96}$/u

export class InvalidIdempotencyKeyError extends Error {
  constructor() {
    super('IDEMPOTENCY_KEY_INVALID')
    this.name = 'InvalidIdempotencyKeyError'
  }
}

export function creditSpendMonthKey(now: Date): string {
  return now.toISOString().slice(0, 7)
}

/**
 * `desktop:<幂等键或其哈希>:<YYYY-MM>`。
 * 前缀 `desktop:` 让这批台账在排查时一眼可辨，也避免与 `job:<id>:g0` 这类既有键空间相撞。
 *
 * **不可读的键取哈希，而不是拒绝。** 桌面端的海关解锁用 `unlock-customs:<domain|company>`，
 * 公司名常带空格或中文（`Hayes Pest Control`、`深圳某某科技`）。若按字符集拒掉，
 * 调用方拿到的是 400——既不是额度不足也不是服务故障，桌面端没有为它设计的分支，
 * 这次解锁就会以一种谁都没预料的方式失败。哈希之后：长度有界（永远放得进 VarChar(128)）、
 * 同一输入永远得到同一个 key（幂等不受影响），只是台账里读不出原文——为可用性付的价格。
 */
export function creditSpendOperationKey(idempotencyKey: string, now: Date): string {
  const trimmed = idempotencyKey.trim()
  if (!trimmed) throw new InvalidIdempotencyKeyError()
  const token = READABLE_KEY.test(trimmed)
    ? trimmed
    : `h:${createHash('sha256').update(trimmed, 'utf8').digest('hex').slice(0, 40)}`
  return `desktop:${token}:${creditSpendMonthKey(now)}`
}
