import { describe, expect, it, vi } from 'vitest'

import { QuotaError, QuotaService } from './quota.service.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const actorId = '22222222-2222-4222-8222-222222222222'
const requestId = '33333333-3333-4333-8333-333333333333'
const legacyBucketId = '44444444-4444-4444-8444-444444444444'
const standardBucketId = '55555555-5555-4555-8555-555555555555'
const context = { tenantId, actorId, requestId }
const legacy = { entitlementKey: 'product.parse', periodKey: '2026-09' }
const standard = { entitlementKey: 'phase0.test.jobs', periodKey: '2026-09' }

describe('QuotaService ordered bucket routing', () => {
  it('uses the standard AI monthly bucket only when the legacy bucket does not exist', async () => {
    const tx = transaction({ lockedBuckets: [undefined, bucket(standardBucketId, 50n)] })

    const balance = await new QuotaService().reserveFromCandidates(tx as never, context, {
      candidates: [legacy, standard], amount: 1n, operationKey: 'job:standard:g0:reserve',
    })

    expect(balance).toEqual({ bucketId: standardBucketId, limit: 50n, used: 0n, reserved: 1n })
    expect(tx.quotaBucket.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId_id: { tenantId, id: standardBucketId } },
    }))
    expect(tx.usageLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ bucketId: standardBucketId, operationKey: 'job:standard:g0:reserve' }),
    }))
  })

  it('uses the legacy development bucket only when the preferred AI monthly bucket is absent', async () => {
    const developmentBucketId = '66666666-6666-4666-8666-666666666666'
    const monthly = { entitlementKey: 'phase0.test.jobs', periodKey: '2026-09' }
    const development = { entitlementKey: 'phase0.test.jobs', periodKey: 'development' }
    const tx = transaction({ lockedBuckets: [undefined, bucket(developmentBucketId, 5n)] })

    const balance = await new QuotaService().reserveFromCandidates(tx as never, context, {
      candidates: [monthly, development], amount: 1n, operationKey: 'job:legacy-development:g0:reserve',
    })

    expect(balance.bucketId).toBe(developmentBucketId)
    expect(tx.usageLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ bucketId: developmentBucketId }),
    }))
  })

  it('does not bypass an exhausted legacy bucket by falling through to the standard bucket', async () => {
    const tx = transaction({ lockedBuckets: [bucket(legacyBucketId, 1n, 1n)] })

    await expect(new QuotaService().reserveFromCandidates(tx as never, context, {
      candidates: [legacy, standard], amount: 1n, operationKey: 'job:exhausted:g0:reserve',
    })).rejects.toEqual(expect.objectContaining<Partial<QuotaError>>({ code: 'QUOTA_EXCEEDED' }))

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2)
    expect(tx.quotaBucket.update).not.toHaveBeenCalled()
    expect(tx.usageLedger.create).not.toHaveBeenCalled()
  })

  it('replays the exact bucket recorded by the reservation after routing order or period changes', async () => {
    const reservation = {
      action: 'RESERVE', amount: 1n, reserveOperationKey: null, bucketId: legacyBucketId,
      balanceAfterUsed: 2n, balanceAfterReserved: 1n,
    }
    const tx = transaction({
      existingReservation: reservation,
      replayBucket: {
        id: legacyBucketId,
        tenantId,
        entitlementKey: 'product.parse',
        periodKey: '2026-08',
        limitValue: 10n,
      },
    })

    const result = await new QuotaService().reserveFromCandidates(tx as never, context, {
      candidates: [
        { entitlementKey: 'product.parse', periodKey: '2026-09' },
        standard,
      ],
      amount: 1n,
      operationKey: 'job:replay:g0:reserve',
    })

    expect(result).toEqual({ bucketId: legacyBucketId, limit: 10n, used: 2n, reserved: 1n })
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1)
    expect(tx.quotaBucket.update).not.toHaveBeenCalled()
    expect(tx.usageLedger.create).not.toHaveBeenCalled()
  })

  it('keeps the exact reserve API conflict check for a reused operation key on another bucket', async () => {
    const tx = transaction({
      existingReservation: {
        action: 'RESERVE', amount: 1n, reserveOperationKey: null, bucketId: legacyBucketId,
        balanceAfterUsed: 0n, balanceAfterReserved: 1n,
      },
      replayBucket: {
        id: legacyBucketId, tenantId, entitlementKey: legacy.entitlementKey,
        periodKey: legacy.periodKey, limitValue: 10n,
      },
    })

    await expect(new QuotaService().reserve(tx as never, context, {
      ...standard, amount: 1n, operationKey: 'job:exact-conflict:g0:reserve',
    })).rejects.toEqual(expect.objectContaining<Partial<QuotaError>>({ code: 'QUOTA_OPERATION_CONFLICT' }))
  })
})

function bucket(id: string, limit: bigint, used = 0n, reserved = 0n) {
  return { id, limit_value: limit, used_value: used, reserved_value: reserved }
}

function transaction(options: {
  lockedBuckets?: Array<ReturnType<typeof bucket> | undefined>
  existingReservation?: Record<string, unknown>
  replayBucket?: Record<string, unknown>
}) {
  const lockedBuckets = [...(options.lockedBuckets ?? [])]
  let rawCall = 0
  return {
    $queryRaw: vi.fn(async () => {
      rawCall += 1
      if (rawCall === 1) return [{ locked: 1 }]
      const candidate = lockedBuckets.shift()
      return candidate ? [candidate] : []
    }),
    usageLedger: {
      findUnique: vi.fn()
        .mockResolvedValueOnce(options.existingReservation ?? null)
        .mockResolvedValue(null),
      create: vi.fn(async () => ({})),
    },
    quotaBucket: {
      findFirst: vi.fn(async () => options.replayBucket ?? null),
      update: vi.fn(async () => ({})),
    },
  }
}
