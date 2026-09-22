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

  it.each(['', '   ', 'has space', 'has/slash', 'emoji🙂', 'quote"key'])(
    '拒绝不安全的幂等键 %j——这串会进唯一索引，不能什么都收',
    (key) => {
      expect(() => creditSpendOperationKey(key, jan)).toThrow(InvalidIdempotencyKeyError)
    },
  )

  it('超长幂等键在入口就拒，而不是留给数据库报错', () => {
    // operation_key 是 VarChar(128)，让它写到一半再炸只会得到一个难读的 DB 错误。
    expect(() => creditSpendOperationKey('a'.repeat(120), jan)).toThrow(InvalidIdempotencyKeyError)
  })
})
