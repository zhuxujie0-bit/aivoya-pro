import { randomUUID } from 'node:crypto'
import {
  QuotaError,
  QuotaService,
  createDatabaseClient,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'

/**
 * 额度强制执行网关（web 运行时 → canonical 额度库）。
 *
 * 各计费动作（买家搜索/联系人挖掘/触达/验证）在真正执行前调用 `reserveCredit`：
 *   - 先扣本月套餐桶（periodKey='YYYY-MM'），不足再扣不过期的加购钱包桶（periodKey='wallet'）；
 *   - 两个桶都超额 → 抛 QuotaExceededError（动作被拦下，前端提示「额度不足」）；
 *   - 动作成功后 commit（把 reserved 落成 used），失败则 release（退回 reserved）。
 *
 * 故障策略（避免误伤/避免把产品搞挂）：
 *   - 未配置 CANONICAL_DATABASE_URL → 直接放行（no-op），额度强制关闭，只告警一次；
 *   - 租户根本没有该额度桶（未开通套餐）→ 放行，不拦截未开通租户。
 *   仅当「桶存在且已用尽」时才拦截。
 *
 * 与 growth-run-quota.ts 同源：QuotaService 无状态，事务里先 set_config 三件套满足 canonical RLS，
 * 再调用 reserve/commit/release。commit/release 通过 RESERVE 台账行定位桶，与月/钱包无关。
 */

export class QuotaExceededError extends Error {
  readonly entitlementKey: string
  constructor(entitlementKey: string) {
    super('QUOTA_EXCEEDED')
    this.name = 'QuotaExceededError'
    this.entitlementKey = entitlementKey
  }
}

export interface QuotaReservation {
  /** Turn the reservation into committed usage (call after the billable work succeeds). */
  commit(): Promise<void>
  /** Return the reserved amount (call if the billable work fails). */
  release(): Promise<void>
}

/** Fail-open handle: used when enforcement is disabled or the tenant has no bucket. */
const NOOP_RESERVATION: QuotaReservation = {
  commit: async () => {},
  release: async () => {},
}

let cachedClient: DatabaseClient | null | undefined
let warned = false

function canonicalClient(): DatabaseClient | null {
  if (cachedClient !== undefined) return cachedClient
  const url = process.env.CANONICAL_DATABASE_URL?.trim()
  cachedClient = url ? createDatabaseClient(url) : null
  if (!cachedClient && !warned) {
    warned = true
    // eslint-disable-next-line no-console
    console.warn('[quota-gate] CANONICAL_DATABASE_URL 未配置 —— 额度强制执行已关闭（放行所有动作）。')
  }
  return cachedClient
}

const quota = new QuotaService()

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

function monthPeriodKey(now: Date): string {
  return now.toISOString().slice(0, 7)
}

async function withCanonicalTransaction<T>(
  client: DatabaseClient,
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
    return callback(tx)
  })
}

/**
 * Reserve `amount` (default 1) credits of `entitlementKey` for a tenant, month bucket first then
 * wallet. Returns a {commit, release} handle. Throws {@link QuotaExceededError} only when a bucket
 * exists but is exhausted; fails open (no-op handle) when enforcement is off or no bucket exists.
 */
export async function reserveCredit(input: {
  tenantId: string
  actorId: string
  entitlementKey: string
  amount?: number
  now?: Date
}): Promise<QuotaReservation> {
  const client = canonicalClient()
  if (!client) return NOOP_RESERVATION

  // Fail open on a non-UUID tenant/actor: in dev the actor resolver uses a placeholder
  // ("default"), and the canonical quota tables are keyed by uuid — casting would 500 the
  // whole action. Real tenants (prod) always pass valid uuids and enforce normally.
  if (!UUID_RE.test(input.tenantId) || !UUID_RE.test(input.actorId)) return NOOP_RESERVATION

  const amount = BigInt(Math.max(1, Math.trunc(input.amount ?? 1)))
  const now = input.now ?? new Date()
  const requestId = randomUUID()
  const opBase = `${input.entitlementKey}:${requestId}`
  const context: TenantTransactionContext = {
    tenantId: input.tenantId,
    actorId: input.actorId,
    requestId,
  }

  const tryReserve = async (periodKey: string): Promise<'ok' | 'exceeded' | 'missing'> => {
    try {
      await withCanonicalTransaction(client, context, (tx) =>
        quota.reserve(tx, context, {
          entitlementKey: input.entitlementKey,
          periodKey,
          amount,
          operationKey: `${opBase}:${periodKey}:reserve`,
        }),
      )
      return 'ok'
    } catch (error) {
      if (error instanceof QuotaError) {
        if (error.code === 'QUOTA_EXCEEDED') return 'exceeded'
        if (error.code === 'QUOTA_BUCKET_NOT_FOUND') return 'missing'
      }
      throw error
    }
  }

  const month = monthPeriodKey(now)
  const monthOutcome = await tryReserve(month)
  let period: string | null = monthOutcome === 'ok' ? month : null

  if (period === null) {
    const walletOutcome = await tryReserve('wallet')
    if (walletOutcome === 'ok') {
      period = 'wallet'
    } else if (monthOutcome === 'missing' && walletOutcome === 'missing') {
      // No bucket anywhere → tenant isn't provisioned for this credit → fail open.
      return NOOP_RESERVATION
    } else {
      // A bucket exists and everything is exhausted → block.
      throw new QuotaExceededError(input.entitlementKey)
    }
  }

  const reserveOperationKey = `${opBase}:${period}:reserve`
  return {
    commit: async () => {
      await withCanonicalTransaction(client, context, (tx) =>
        quota.commit(tx, context, { operationKey: `${opBase}:${period}:commit`, reserveOperationKey }),
      )
    },
    release: async () => {
      await withCanonicalTransaction(client, context, (tx) =>
        quota.release(tx, context, { operationKey: `${opBase}:${period}:release`, reserveOperationKey }),
      )
    },
  }
}
