import { describe, expect, it } from 'vitest'
import {
  creditSpendOperationKey,
  InvalidIdempotencyKeyError,
} from './credit-spend-operation-key.js'

/**
 * 这组用例守的是扣费的**重复语义**——它直接决定用户被收几次钱。
 *
 * 背景：usage_ledger 的 operationKey 在租户内永久唯一，且月度重置不清台账。
 * 桌面端发来的幂等键只有「动作:域名」、不含时间，直接用会让同一域名永远只扣一次。
 */
describe('桌面扣费的 operationKey', () => {
  const jan = new Date('2026-01-15T10:00:00.000Z')

  it('同月内同一幂等键得到同一个 key——重试/双击/断网重发都不会重复扣', () => {
    const early = creditSpendOperationKey('unlock-email:example.com', new Date('2026-01-01T00:00:00.000Z'))
    const late = creditSpendOperationKey('unlock-email:example.com', new Date('2026-01-31T23:59:59.000Z'))
    expect(late).toBe(early)
  })

  it('跨月重新计费——三个月后再解锁同一域名要重新付费', () => {
    // 若没有这条分片，台账会把三个月前那次当成同一笔，直接返回、一分不扣。
    const january = creditSpendOperationKey('unlock-email:example.com', jan)
    const april = creditSpendOperationKey('unlock-email:example.com', new Date('2026-04-15T10:00:00.000Z'))
    expect(april).not.toBe(january)
  })

  it('不同动作、不同域名互不干扰', () => {
    const email = creditSpendOperationKey('unlock-email:example.com', jan)
    const customs = creditSpendOperationKey('unlock-customs:example.com', jan)
    const other = creditSpendOperationKey('unlock-email:other.com', jan)
    expect(new Set([email, customs, other]).size).toBe(3)
  })

  it('带 desktop: 前缀，不与既有的 job:<id>:g0 键空间相撞', () => {
    expect(creditSpendOperationKey('unlock-email:example.com', jan))
      .toBe('desktop:unlock-email:example.com:2026-01')
  })

  it.each(['', '   '])('空幂等键 %j 拒绝——没有键就没有幂等，重试会重复扣费', (key) => {
    expect(() => creditSpendOperationKey(key, jan)).toThrow(InvalidIdempotencyKeyError)
  })

  /**
   * 桌面端海关解锁的键是 `unlock-customs:<domain|company>`，公司名常带空格或中文。
   * 按字符集拒掉会回 400——既不是额度不足也不是故障，桌面端没有为它设计的分支。
   */
  it.each([
    'unlock-customs:Hayes Pest Control',
    'unlock-customs:深圳市数元启智科技有限公司',
    'has/slash',
    'quote"key',
  ])('含空格/中文/特殊字符的键 %j 取哈希而不是拒绝', (key) => {
    const opKey = creditSpendOperationKey(key, jan)
    expect(opKey).toMatch(/^desktop:h:[0-9a-f]{40}:2026-01$/u)
    // 幂等不受影响：同一输入永远得到同一个 key。
    expect(creditSpendOperationKey(key, jan)).toBe(opKey)
  })

  it('不同的公司名哈希后仍互不相同', () => {
    const a = creditSpendOperationKey('unlock-customs:Hayes Pest Control', jan)
    const b = creditSpendOperationKey('unlock-customs:Deep South Pest Control', jan)
    expect(a).not.toBe(b)
  })

  it('再长的键也放得进 operation_key 的 VarChar(128)', () => {
    // 让它写到一半被数据库拒掉，只会得到一个难读的 DB 错误。
    expect(creditSpendOperationKey('a'.repeat(500), jan).length).toBeLessThanOrEqual(128)
    expect(creditSpendOperationKey(`unlock-customs:${'公司'.repeat(200)}`, jan).length).toBeLessThanOrEqual(128)
  })
})
