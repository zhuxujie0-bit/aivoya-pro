import { randomUUID } from "node:crypto"
import {
  createDatabaseClient,
  jobQuotaOperationKeys,
  QuotaService,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
} from "@aivoya/database"

export interface GrowthRunQuota {
  reserve(input: { tenantId: string; actorId: string; runId: string }): Promise<void>
  commit(input: { tenantId: string; actorId: string; runId: string }): Promise<void>
  release(input: { tenantId: string; actorId: string; runId: string }): Promise<void>
}

type GrowthRunQuotaService = Pick<QuotaService, "reserve" | "commit" | "release">

export interface CanonicalGrowthRunQuotaOptions {
  databaseUrl?: string
  /** Test seam; production uses the lazy client created from databaseUrl. */
  client?: DatabaseClient
  /** Test seam; production uses QuotaService directly. */
  quotaService?: GrowthRunQuotaService
}

let canonicalClient: DatabaseClient | null = null

function getCanonicalClient(
  databaseUrl: string | undefined,
  injectedClient: DatabaseClient | undefined,
): DatabaseClient | null {
  if (injectedClient) return injectedClient
  const url = databaseUrl?.trim()
  if (!url) return null
  canonicalClient ??= createDatabaseClient(url)
  return canonicalClient
}

export class CanonicalGrowthRunQuota implements GrowthRunQuota {
  private readonly options: CanonicalGrowthRunQuotaOptions
  private readonly quotaService: GrowthRunQuotaService

  constructor(options: CanonicalGrowthRunQuotaOptions) {
    this.options = options
    this.quotaService = options.quotaService ?? new QuotaService()
  }

  async reserve(input: { tenantId: string; actorId: string; runId: string }): Promise<void> {
    const keys = jobQuotaOperationKeys(input.runId, 0)
    await this.transact(input, async (tx, context) => {
      await this.quotaService.reserve(tx, context, {
        entitlementKey: "phase0.test.jobs",
        periodKey: "development",
        amount: 1n,
        operationKey: keys.reserve,
      })
    })
  }

  async commit(input: { tenantId: string; actorId: string; runId: string }): Promise<void> {
    const keys = jobQuotaOperationKeys(input.runId, 0)
    await this.transact(input, async (tx, context) => {
      await this.quotaService.commit(tx, context, {
        operationKey: keys.commit,
        reserveOperationKey: keys.reserve,
      })
    })
  }

  async release(input: { tenantId: string; actorId: string; runId: string }): Promise<void> {
    const keys = jobQuotaOperationKeys(input.runId, 0)
    await this.transact(input, async (tx, context) => {
      await this.quotaService.release(tx, context, {
        operationKey: keys.release,
        reserveOperationKey: keys.reserve,
      })
    })
  }

  private async transact(
    input: { tenantId: string; actorId: string; runId: string },
    callback: (tx: Prisma.TransactionClient, context: TenantTransactionContext) => Promise<void>,
  ): Promise<void> {
    const client = getCanonicalClient(this.options.databaseUrl, this.options.client)
    if (!client) throw new Error("CANONICAL_DATABASE_URL is required for growth-run quota")

    const context: TenantTransactionContext = {
      tenantId: input.tenantId,
      actorId: input.actorId,
      requestId: randomUUID(),
    }
    await client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      await callback(tx, context)
    })
  }
}

export function createCanonicalGrowthRunQuota(
  options: CanonicalGrowthRunQuotaOptions = {},
): GrowthRunQuota {
  return new CanonicalGrowthRunQuota(options)
}
