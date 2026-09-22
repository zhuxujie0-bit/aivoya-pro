import { ConflictException, Inject, Injectable } from '@nestjs/common'
import {
  QuotaError,
  QuotaService,
  withTenantTransaction,
  type TenantTransactionContext,
} from '@aivoya/database'
import type { CreditSpendRequest, CreditSpendResponse } from '@aivoya/contracts'
import type { AuthContext } from '../auth/auth-context.js'
import { creditSpendMonthKey, creditSpendOperationKey } from './credit-spend-operation-key.js'

/**
 * 桌面端直接扣费。
 *
 * **在同一个事务里 reserve + commit。** 这一点是有意的，也是这个端点与其余扣费路径
 * 最大的差别，值得说清楚：
 *
 * 其余扣费都是 reserve → 执行业务 → commit/release 三段式，业务失败自动退回。
 * 但桌面端的解锁动作发生在**服务端之外**——服务端发不出请求、也看不到结果，
 * 没有「业务成功」这个信号可以等。留一个挂着的 reserved 更糟：它会一直占着额度、
 * 没有任何人来结算，用户看到余额少了却查不到消费记录。
 *
 * 所以这里一次性落成 used。**代价是：桌面端扣费成功后若解锁失败，这 1 个额度不会退。**
 * 这个代价是可接受的（单次 1 credit，且桌面端只在扣费成功后才执行解锁，失败面很窄），
 * 但必须被知道——commit 之后无法 release（quota.service.ts:278 的
 * QUOTA_RESERVATION_SETTLED 会挡住），要退只能走运营侧的 adjust。
 *
 * 幂等由 operationKey 保证，月份分片见 credit-spend-operation-key.ts。
 */
@Injectable()
export class CreditSpendService {
  constructor(@Inject(QuotaService) private readonly quota: QuotaService) {}

  async spend(
    auth: AuthContext,
    requestId: string,
    idempotencyKey: string,
    input: CreditSpendRequest,
    now = new Date(),
  ): Promise<CreditSpendResponse> {
    const context: TenantTransactionContext = {
      tenantId: auth.tenantId,
      actorId: auth.actorId,
      requestId,
    }
    const reserveOperationKey = creditSpendOperationKey(idempotencyKey, now)
    const amount = BigInt(input.amount)
    // 与 operationKey 里的月份分片**同源**：两处各算各的，跨月那一刻会错开——
    // 扣的是新月份的桶，幂等键却还算在上个月，或者反过来。
    const periodKey = creditSpendMonthKey(now)

    try {
      return await withTenantTransaction(context, async (tx) => {
        // 先探一次台账：命中说明这笔早就扣过了，直接回当前余额，不再走 reserve/commit。
        // 少了这一步，重放会在 commit 阶段撞上 QUOTA_RESERVATION_SETTLED 抛错，
        // 把一次「本该幂等成功」的重试变成 500。
        const replayed = await tx.usageLedger.findUnique({
          where: {
            tenantId_operationKey: { tenantId: context.tenantId, operationKey: reserveOperationKey },
          },
          select: { bucketId: true },
        })
        if (replayed) {
          return { ok: true, remaining: await remainingOf(tx, context.tenantId, replayed.bucketId), replayed: true }
        }

        // 当月套餐桶优先，不足再吃不过期的 wallet 加购桶——与 web 侧 quota-gate 同一口径。
        const balance = await this.quota.reserveFromCandidates(tx, context, {
          candidates: [
            { entitlementKey: input.key, periodKey },
            { entitlementKey: input.key, periodKey: 'wallet' },
          ],
          amount,
          operationKey: reserveOperationKey,
        })
        await this.quota.commit(tx, context, {
          operationKey: `${reserveOperationKey}:commit`,
          reserveOperationKey,
        })
        // commit 把 reserved 转成 used，总可用量不变，所以这里用 reserve 后的快照算即可。
        const remaining = Number(balance.limit - balance.used - balance.reserved)
        return { ok: true, remaining, replayed: false }
      })
    } catch (error) {
      if (error instanceof QuotaError && error.code === 'QUOTA_EXCEEDED') {
        throw new ConflictException({ code: 'QUOTA_EXCEEDED' })
      }
      // 租户没有这个额度桶（未开通该计量器）→ 放行不扣，与服务端既有的 fail-open 立场一致
      // （quota-gate.ts:143-149）：宁可漏扣，也不要因为计费层把桌面端的功能卡死。
      if (error instanceof QuotaError && error.code === 'QUOTA_BUCKET_NOT_FOUND') {
        return { ok: true, remaining: 0, replayed: false }
      }
      throw error
    }
  }
}

async function remainingOf(
  tx: Parameters<Parameters<typeof withTenantTransaction>[1]>[0],
  tenantId: string,
  bucketId: string,
): Promise<number> {
  const bucket = await tx.quotaBucket.findFirst({
    where: { id: bucketId, tenantId },
    select: { limitValue: true, usedValue: true, reservedValue: true },
  })
  if (!bucket) return 0
  return Number(bucket.limitValue - bucket.usedValue - bucket.reservedValue)
}
