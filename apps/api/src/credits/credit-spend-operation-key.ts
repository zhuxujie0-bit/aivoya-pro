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

/** 幂等键允许的字符：防止把任意输入拼进唯一索引里。 */
const SAFE_KEY = /^[A-Za-z0-9._:@-]{1,96}$/u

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
 * `desktop:<幂等键>:<YYYY-MM>`。
 * 前缀 `desktop:` 让这批台账在排查时一眼可辨，也避免与 `job:<id>:g0` 这类既有键空间相撞。
 */
export function creditSpendOperationKey(idempotencyKey: string, now: Date): string {
  const trimmed = idempotencyKey.trim()
  if (!SAFE_KEY.test(trimmed)) throw new InvalidIdempotencyKeyError()
  const key = `desktop:${trimmed}:${creditSpendMonthKey(now)}`
  // operation_key 列是 VarChar(128)：超长会在写入时报数据库错误，不如在入口就拒掉。
  if (key.length > 128) throw new InvalidIdempotencyKeyError()
  return key
}
