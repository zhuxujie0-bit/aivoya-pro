import { describe, expect, it, vi } from "vitest"
import { type DatabaseClient, type Prisma } from "@aivoya/database"

import { createCanonicalGrowthRunQuota } from "./growth-run-quota"

const tenantId = "11111111-1111-4111-8111-111111111111"
const actorId = "22222222-2222-4222-8222-222222222222"
const runId = "growth-run-test"

function sqlFromCall(call: readonly unknown[]): string {
  const template = call[0] as readonly string[]
  return template.join("?")
}

describe("canonical growth-run quota", () => {
  it("sets the RLS context and delegates the expected quota operations", async () => {
    const queryRaw = vi.fn(async () => [])
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient
    const transaction = vi.fn(async (callback: (value: Prisma.TransactionClient) => Promise<unknown>) => callback(tx))
    const client = { $transaction: transaction } as unknown as DatabaseClient
    const quotaService = {
      reserve: vi.fn(async () => undefined),
      commit: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    }
    const quota = createCanonicalGrowthRunQuota({ client, quotaService })

    await quota.reserve({ tenantId, actorId, runId })
    await quota.commit({ tenantId, actorId, runId })
    await quota.release({ tenantId, actorId, runId })

    expect(transaction).toHaveBeenCalledTimes(3)
    expect(queryRaw).toHaveBeenCalledTimes(9)
    expect(queryRaw.mock.calls.map((call) => sqlFromCall(call))).toEqual([
      "SELECT set_config('app.tenant_id', ?, true)",
      "SELECT set_config('app.actor_id', ?, true)",
      "SELECT set_config('app.request_id', ?, true)",
      "SELECT set_config('app.tenant_id', ?, true)",
      "SELECT set_config('app.actor_id', ?, true)",
      "SELECT set_config('app.request_id', ?, true)",
      "SELECT set_config('app.tenant_id', ?, true)",
      "SELECT set_config('app.actor_id', ?, true)",
      "SELECT set_config('app.request_id', ?, true)",
    ])
    expect(quotaService.reserve).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ tenantId, actorId, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) }),
      {
        entitlementKey: "phase0.test.jobs",
        periodKey: "development",
        amount: 1n,
        operationKey: `job:${runId}:g0:reserve`,
      },
    )
    expect(quotaService.commit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ tenantId, actorId }),
      {
        operationKey: `job:${runId}:g0:commit`,
        reserveOperationKey: `job:${runId}:g0:reserve`,
      },
    )
    expect(quotaService.release).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ tenantId, actorId }),
      {
        operationKey: `job:${runId}:g0:release`,
        reserveOperationKey: `job:${runId}:g0:reserve`,
      },
    )
  })

  it("fails closed when the canonical database URL is not configured", async () => {
    const quotaService = {
      reserve: vi.fn(async () => undefined),
      commit: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    }
    const quota = createCanonicalGrowthRunQuota({ quotaService })

    await expect(quota.reserve({ tenantId, actorId, runId })).rejects.toThrow(
      "CANONICAL_DATABASE_URL is required for growth-run quota",
    )
    expect(quotaService.reserve).not.toHaveBeenCalled()
  })
})
