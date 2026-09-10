import { Prisma } from '../generated/prisma/client.js'
import { UsageAction } from '../generated/prisma/enums.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'

export type QuotaBalance = Readonly<{
  bucketId: string
  limit: bigint
  used: bigint
  reserved: bigint
}>

export type ReserveQuotaInput = Readonly<{
  entitlementKey: string
  periodKey: string
  amount: bigint
  operationKey: string
}>

export type QuotaBucketCandidate = Readonly<{
  entitlementKey: string
  periodKey: string
}>

export type ReserveQuotaFromCandidatesInput = Readonly<{
  candidates: readonly QuotaBucketCandidate[]
  amount: bigint
  operationKey: string
}>

export type SettleQuotaInput = Readonly<{
  operationKey: string
  reserveOperationKey: string
}>

export type AdjustQuotaInput = Readonly<{
  entitlementKey: string
  periodKey: string
  /** Signed change to the bucket's limit: positive to grant/top-up, negative to deduct. */
  delta: bigint
  operationKey: string
  reason?: string
}>

type LockedBucket = Readonly<{
  id: string
  limit_value: bigint
  used_value: bigint
  reserved_value: bigint
}>

export class QuotaError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'QuotaError'
  }
}

export class QuotaService {
  async reserve(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: ReserveQuotaInput,
  ): Promise<QuotaBalance> {
    return this.reserveCandidateList(tx, context, {
      candidates: [{ entitlementKey: input.entitlementKey, periodKey: input.periodKey }],
      amount: input.amount,
      operationKey: input.operationKey,
    }, true)
  }

  /**
   * Reserves from the first existing bucket in caller-defined priority order. Once a bucket is
   * found, quota exhaustion is terminal and never falls through to a later candidate. A replay
   * follows the same entitlement bucket already recorded by the immutable reservation ledger,
   * even if the current month or the caller's preferred order has changed.
   */
  async reserveFromCandidates(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: ReserveQuotaFromCandidatesInput,
  ): Promise<QuotaBalance> {
    return this.reserveCandidateList(tx, context, input, false)
  }

  private async reserveCandidateList(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: ReserveQuotaFromCandidatesInput,
    requireCandidateMatchOnReplay: boolean,
  ): Promise<QuotaBalance> {
    if (input.amount <= 0n) throw new QuotaError('QUOTA_INVALID_AMOUNT')
    if (input.candidates.length < 1 || input.candidates.some(({ entitlementKey, periodKey }) =>
      !entitlementKey.trim() || !periodKey.trim())) {
      throw new QuotaError('QUOTA_ROUTING_INVALID')
    }
    const candidateKeys = input.candidates.map(({ entitlementKey, periodKey }) => `${entitlementKey}\u0000${periodKey}`)
    if (new Set(candidateKeys).size !== candidateKeys.length) throw new QuotaError('QUOTA_ROUTING_INVALID')

    await this.lockOperation(tx, context, input.operationKey)
    const existing = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.operationKey } },
    })
    if (existing) return this.replayCandidateReserve(
      tx, context, input, existing, requireCandidateMatchOnReplay,
    )

    let bucket: LockedBucket | undefined
    for (const candidate of input.candidates) {
      try {
        bucket = await this.lockBucketForKey(tx, context, candidate)
        break
      } catch (error) {
        if (!(error instanceof QuotaError) || error.code !== 'QUOTA_BUCKET_NOT_FOUND') throw error
      }
    }
    if (!bucket) throw new QuotaError('QUOTA_BUCKET_NOT_FOUND')
    const raced = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.operationKey } },
    })
    if (raced) return this.replayCandidateReserve(
      tx, context, input, raced, requireCandidateMatchOnReplay,
    )

    if (bucket.used_value + bucket.reserved_value + input.amount > bucket.limit_value) {
      throw new QuotaError('QUOTA_EXCEEDED')
    }
    const balance = toBalance(bucket, bucket.used_value, bucket.reserved_value + input.amount)
    await tx.quotaBucket.update({
      data: { reservedValue: balance.reserved },
      where: { tenantId_id: { tenantId: context.tenantId, id: bucket.id } },
    })
    await tx.usageLedger.create({
      data: ledgerData(context, balance, {
        action: UsageAction.RESERVE,
        operationKey: input.operationKey,
        amount: input.amount,
      }),
    })
    return balance
  }

  private async replayCandidateReserve(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: ReserveQuotaFromCandidatesInput,
    entry: { action: UsageAction; amount: bigint; reserveOperationKey: string | null; bucketId: string; balanceAfterUsed: bigint; balanceAfterReserved: bigint },
    requireCandidateMatch: boolean,
  ): Promise<QuotaBalance> {
    const bucket = await tx.quotaBucket.findFirst({
      where: { id: entry.bucketId, tenantId: context.tenantId },
    })
    // Routed reservations treat the immutable ledger as authoritative because the current
    // candidates may describe a later month or plan. Exact reserve() calls retain their historical
    // route-conflict check through requireCandidateMatch.
    const routeAllowed = bucket && input.candidates.some(({ entitlementKey, periodKey }) =>
      bucket.entitlementKey === entitlementKey
      && (!requireCandidateMatch || bucket.periodKey === periodKey))
    if (!bucket || !routeAllowed || entry.action !== UsageAction.RESERVE
      || entry.amount !== input.amount || entry.reserveOperationKey !== null) {
      throw new QuotaError('QUOTA_OPERATION_CONFLICT')
    }
    return { bucketId: bucket.id, limit: bucket.limitValue, used: entry.balanceAfterUsed, reserved: entry.balanceAfterReserved }
  }

  /**
   * Directly grant (positive delta) or deduct (negative delta) a bucket's limit — the
   * primitive behind operator "调额度" and top-up fulfilment. Writes an immutable ADJUST
   * ledger entry. Idempotent on `operationKey`. Never touches used/reserved, so it cannot
   * strand in-flight reservations; a deduction that would push the limit below current
   * used+reserved is rejected.
   */
  async adjust(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: AdjustQuotaInput,
  ): Promise<QuotaBalance> {
    if (input.delta === 0n) throw new QuotaError('QUOTA_INVALID_AMOUNT')

    await this.lockOperation(tx, context, input.operationKey)
    const existing = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.operationKey } },
    })
    if (existing) return this.replayAdjust(tx, context, input, existing)

    const bucket = await this.lockBucketForKey(tx, context, input)
    const raced = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.operationKey } },
    })
    if (raced) return this.replayAdjust(tx, context, input, raced)

    const newLimit = bucket.limit_value + input.delta
    if (newLimit < bucket.used_value + bucket.reserved_value) {
      throw new QuotaError('QUOTA_ADJUST_BELOW_USAGE')
    }
    const balance: QuotaBalance = {
      bucketId: bucket.id,
      limit: newLimit,
      used: bucket.used_value,
      reserved: bucket.reserved_value,
    }
    await tx.quotaBucket.update({
      data: { limitValue: newLimit },
      where: { tenantId_id: { tenantId: context.tenantId, id: bucket.id } },
    })
    await tx.usageLedger.create({
      data: {
        ...ledgerData(context, balance, {
          action: UsageAction.ADJUST,
          operationKey: input.operationKey,
          amount: input.delta,
        }),
        reason: input.reason ?? null,
      },
    })
    return balance
  }

  private async replayAdjust(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: AdjustQuotaInput,
    entry: { action: UsageAction; amount: bigint; bucketId: string; balanceAfterUsed: bigint; balanceAfterReserved: bigint },
  ): Promise<QuotaBalance> {
    const bucket = await tx.quotaBucket.findFirst({
      where: {
        id: entry.bucketId, tenantId: context.tenantId,
        entitlementKey: input.entitlementKey, periodKey: input.periodKey,
      },
    })
    if (!bucket || entry.action !== UsageAction.ADJUST || entry.amount !== input.delta) {
      throw new QuotaError('QUOTA_OPERATION_CONFLICT')
    }
    return { bucketId: bucket.id, limit: bucket.limitValue, used: entry.balanceAfterUsed, reserved: entry.balanceAfterReserved }
  }

  async commit(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: SettleQuotaInput,
  ): Promise<QuotaBalance> {
    return this.settle(tx, context, input, UsageAction.COMMIT)
  }

  async release(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: SettleQuotaInput,
  ): Promise<QuotaBalance> {
    return this.settle(tx, context, input, UsageAction.RELEASE)
  }

  private async settle(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: SettleQuotaInput,
    action: typeof UsageAction.COMMIT | typeof UsageAction.RELEASE,
  ): Promise<QuotaBalance> {
    await this.lockOperation(tx, context, input.operationKey)
    const existing = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.operationKey } },
    })
    if (existing) return this.replaySettle(tx, context, input, action, existing)

    const reservation = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.reserveOperationKey } },
    })
    if (!reservation || reservation.action !== UsageAction.RESERVE) {
      throw new QuotaError('QUOTA_RESERVATION_NOT_FOUND')
    }
    const bucket = await this.lockBucketById(tx, context, reservation.bucketId)
    const raced = await tx.usageLedger.findUnique({
      where: { tenantId_operationKey: { tenantId: context.tenantId, operationKey: input.operationKey } },
    })
    if (raced) return this.replaySettle(tx, context, input, action, raced)
    const settled = await tx.usageLedger.findFirst({
      where: { tenantId: context.tenantId, reserveOperationKey: input.reserveOperationKey },
    })
    if (settled) throw new QuotaError('QUOTA_RESERVATION_SETTLED')
    if (bucket.reserved_value < reservation.amount) throw new QuotaError('QUOTA_RESERVATION_SETTLED')

    const used = action === UsageAction.COMMIT
      ? bucket.used_value + reservation.amount
      : bucket.used_value
    const balance = toBalance(bucket, used, bucket.reserved_value - reservation.amount)
    await tx.quotaBucket.update({
      data: { usedValue: balance.used, reservedValue: balance.reserved },
      where: { tenantId_id: { tenantId: context.tenantId, id: bucket.id } },
    })
    await tx.usageLedger.create({
      data: ledgerData(context, balance, {
        action,
        operationKey: input.operationKey,
        reserveOperationKey: input.reserveOperationKey,
        amount: reservation.amount,
      }),
    })
    return balance
  }

  private async replaySettle(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: SettleQuotaInput,
    action: typeof UsageAction.COMMIT | typeof UsageAction.RELEASE,
    entry: { action: UsageAction; reserveOperationKey: string | null; bucketId: string; balanceAfterUsed: bigint; balanceAfterReserved: bigint },
  ): Promise<QuotaBalance> {
    const bucket = await tx.quotaBucket.findFirst({ where: { id: entry.bucketId, tenantId: context.tenantId } })
    if (!bucket || entry.action !== action || entry.reserveOperationKey !== input.reserveOperationKey) {
      throw new QuotaError('QUOTA_OPERATION_CONFLICT')
    }
    return { bucketId: bucket.id, limit: bucket.limitValue, used: entry.balanceAfterUsed, reserved: entry.balanceAfterReserved }
  }

  private async lockBucketForKey(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: { entitlementKey: string; periodKey: string },
  ): Promise<LockedBucket> {
    const rows = await tx.$queryRaw<LockedBucket[]>`
      SELECT id, limit_value, used_value, reserved_value
      FROM quota_buckets
      WHERE tenant_id = ${context.tenantId}::uuid
        AND entitlement_key = ${input.entitlementKey}
        AND period_key = ${input.periodKey}
      FOR UPDATE
    `
    if (rows.length !== 1) throw new QuotaError('QUOTA_BUCKET_NOT_FOUND')
    return rows[0]!
  }

  private async lockBucketById(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    bucketId: string,
  ): Promise<LockedBucket> {
    const rows = await tx.$queryRaw<LockedBucket[]>`
      SELECT id, limit_value, used_value, reserved_value
      FROM quota_buckets
      WHERE tenant_id = ${context.tenantId}::uuid AND id = ${bucketId}::uuid
      FOR UPDATE
    `
    if (rows.length !== 1) throw new QuotaError('QUOTA_RESERVATION_NOT_FOUND')
    return rows[0]!
  }

  private async lockOperation(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    operationKey: string,
  ): Promise<void> {
    await tx.$queryRaw<Array<{ locked: number }>>`
      SELECT 1 AS locked
      FROM pg_advisory_xact_lock(
        hashtextextended(${`${context.tenantId}:${operationKey}`}, ${0n})
      )
    `
  }
}

function toBalance(bucket: LockedBucket, used: bigint, reserved: bigint): QuotaBalance {
  return { bucketId: bucket.id, limit: bucket.limit_value, used, reserved }
}

function ledgerData(
  context: TenantTransactionContext,
  balance: QuotaBalance,
  input: { action: UsageAction; operationKey: string; reserveOperationKey?: string; amount: bigint },
) {
  return {
    tenantId: context.tenantId,
    bucketId: balance.bucketId,
    action: input.action,
    operationKey: input.operationKey,
    reserveOperationKey: input.reserveOperationKey ?? null,
    amount: input.amount,
    balanceAfterUsed: balance.used,
    balanceAfterReserved: balance.reserved,
    actorId: context.actorId,
    requestId: context.requestId,
  }
}
