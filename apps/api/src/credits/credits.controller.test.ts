import { BadRequestException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import { CreditsController } from './credits.controller.js'
import type { CreditSpendService } from './credit-spend.service.js'
import { InvalidIdempotencyKeyError } from './credit-spend-operation-key.js'

/**
 * 桌面端扣费端点的 HTTP 契约。
 *
 * 这个文件存在的原因和 login-me-snapshot.controller.test.ts 一样：同目录下走数据库的
 * integration 测试需要 AIVOYA_TEST_POSTGRES16_ADMIN_URL 才会执行，而本地与 CI 都没设置，
 * 整组被跳过。**没有这组用例，端点的入参校验与错误映射就没有任何自动化保护。**
 */

function setup(spend = vi.fn(async () => ({ ok: true as const, remaining: 79, replayed: false }))) {
  const controller = new CreditsController({ spend } as unknown as CreditSpendService)
  const request = {
    auth: { tenantId: 't', actorId: 'a', membershipId: 'm', sessionId: 's', permissions: [] },
    requestId: 'r',
  } as never
  return { controller, spend, request }
}

const BODY = { key: 'lead.enrich', amount: 1, reason: 'desktop:unlock-email' }

describe('POST /api/v1/credits/spend', () => {
  it('正常扣费返回余额，并把幂等键原样交给 service', async () => {
    const { controller, spend, request } = setup()

    const result = await controller.spend(request, 'unlock-email:example.com', BODY)

    expect(result).toEqual({ ok: true, remaining: 79, replayed: false })
    expect(spend).toHaveBeenCalledWith(
      expect.anything(), 'r', 'unlock-email:example.com', { key: 'lead.enrich', amount: 1, reason: 'desktop:unlock-email' },
    )
  })

  it('amount 可省略，默认扣 1', async () => {
    const { controller, spend, request } = setup()

    await controller.spend(request, 'unlock-email:example.com', { key: 'lead.verify' })

    expect(spend.mock.calls[0]![3]).toMatchObject({ key: 'lead.verify', amount: 1 })
  })

  it.each([undefined, '', '   '])(
    '缺少 Idempotency-Key（%j）直接 400，不扣费',
    async (key) => {
      // 没有幂等键的话，一次网络重试就是又扣一次钱。与其让调用方在不知情的情况下
      // 重复付费，不如在入口明确要求。
      const { controller, spend, request } = setup()

      await expect(controller.spend(request, key, BODY)).rejects.toThrow(BadRequestException)
      expect(spend).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['额度键不在可购买清单内', { key: 'product.parse', amount: 1 }],
    ['额度键是任意字符串', { key: 'anything', amount: 1 }],
    ['amount 为 0', { key: 'lead.enrich', amount: 0 }],
    ['amount 为负', { key: 'lead.enrich', amount: -5 }],
    ['amount 非整数', { key: 'lead.enrich', amount: 1.5 }],
    ['amount 超过防呆上限', { key: 'lead.enrich', amount: 101 }],
    ['body 为空', {}],
  ])('%s 时 400，不扣费', async (_label, body) => {
    const { controller, spend, request } = setup()

    await expect(controller.spend(request, 'unlock-email:example.com', body)).rejects.toThrow(BadRequestException)
    expect(spend).not.toHaveBeenCalled()
  })

  it('幂等键非法时映射成 400 而不是漏成 500——它会进唯一索引', async () => {
    // 校验在 service 里（creditSpendOperationKey 同时负责校验与拼接），
    // controller 的职责是把那个领域错误翻成正确的 HTTP 语义。少了这层映射，
    // 一个纯粹的入参问题会以 500 的面目出现，调用方会以为是服务端故障而去重试。
    const spend = vi.fn(async () => { throw new InvalidIdempotencyKeyError() })
    const { controller, request } = setup(spend as never)

    await expect(controller.spend(request, 'has space', BODY)).rejects.toThrow(BadRequestException)
  })

  it('重放时如实标注 replayed，调用方据此区分「刚扣掉」与「早就扣过」', async () => {
    const spend = vi.fn(async () => ({ ok: true as const, remaining: 79, replayed: true }))
    const { controller, request } = setup(spend)

    expect(await controller.spend(request, 'unlock-email:example.com', BODY)).toMatchObject({ replayed: true })
  })
})
