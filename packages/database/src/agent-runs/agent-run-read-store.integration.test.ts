import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentRunReadStore } from './agent-run-read-store.js'

describe('AgentRunReadStore restricted functions', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const app = createDatabaseClient(fixture.urls.app)
  const worker = createDatabaseClient(fixture.urls.worker)
  const store = new AgentRunReadStore()
  let actorId: string
  let tenantA: string
  let tenantB: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `agent-run-reader-${randomUUID()}@aivoya.local`,
      displayName: 'Agent run reader',
    } })
    actorId = actor.id
    ;[tenantA, tenantB] = (await Promise.all(['a', 'b'].map(async (suffix) => (
      await admin.tenant.create({ data: {
        slug: `agent-run-reader-${suffix}-${randomUUID()}`,
        name: `Agent run reader ${suffix}`,
        createdById: actor.id,
      } })
    )))).map(({ id }) => id)

    const startedAt = new Date(Date.now() - 5 * 60 * 1_000)
    await admin.agentRun.createMany({ data: [
      run(tenantA, 'xiwei', 'RUNNING', startedAt),
      run(tenantA, 'xiwei', 'SUCCEEDED', new Date(Date.now() - 10 * 60 * 1_000)),
      run(tenantA, 'guanlan', 'FAILED', new Date(Date.now() - 15 * 60 * 1_000), 'Safe failure.'),
      run(tenantB, 'fupan', 'RUNNING', new Date(Date.now() - 20 * 60 * 1_000)),
    ] })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect(), worker.$disconnect()]))

  it('returns status, per-kind, and recent safe projections for only the current tenant', async () => {
    const result = await transaction(tenantA, async (tx) => ({
      summary: await store.summary(tx, tenantA),
      recent: await store.recent(tx, tenantA, { limit: 20 }),
    }))

    expect(result.summary).toMatchObject({
      statusCounts: {
        RUNNING: 1, SUCCEEDED: 1, FAILED: 1, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
      },
      completedLast24Hours: 1,
      today: expect.objectContaining({ executionCount: 3, successRate: 0.5, averageDurationMs: 0 }),
      byKind: [
        {
          kind: 'guanlan', running: 0, succeededLast24Hours: 0, failedLast24Hours: 1,
          todayExecutionCount: 1, todaySuccessRate: 0, todayAverageDurationMs: 0,
        },
        {
          kind: 'xiwei', running: 1, succeededLast24Hours: 1, failedLast24Hours: 0,
          todayExecutionCount: 2, todaySuccessRate: 1, todayAverageDurationMs: 0,
        },
      ],
    })
    expect(result.recent).toHaveLength(3)
    expect(result.recent[0]).toEqual(expect.objectContaining({
      kind: 'xiwei', status: 'RUNNING', summary: null,
    }))
    expect(result.recent[2]).toEqual(expect.objectContaining({
      kind: 'guanlan', status: 'FAILED', summary: 'Safe failure.',
    }))
    expect(result.recent.every((row) => {
      const keys = Object.keys(row).sort()
      return keys.join(',') === 'createdAt,id,kind,status,summary,updatedAt'
    })).toBe(true)
  })

  it('enforces status and limit filters inside the database boundary', async () => {
    const rows = await transaction(tenantA, (tx) => store.recent(tx, tenantA, {
      limit: 1,
      status: 'FAILED',
    }))

    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual(expect.objectContaining({ status: 'FAILED', summary: 'Safe failure.' }))
  })

  it('returns no data when a caller passes a tenant other than its transaction tenant', async () => {
    const result = await transaction(tenantA, async (tx) => ({
      summary: await store.summary(tx, tenantB),
      recent: await store.recent(tx, tenantB, { limit: 20 }),
    }))

    expect(result.summary).toEqual({
      statusCounts: {
        RUNNING: 0, SUCCEEDED: 0, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
      },
      completedLast24Hours: 0,
      lastUpdatedAt: null,
      today: { executionCount: 0, successRate: null, averageDurationMs: null },
      byKind: [],
    })
    expect(result.recent).toEqual([])
  })

  it('grants only the two function calls to the app role and does not grant them to the worker', async () => {
    const [acl] = await admin.$queryRaw<Array<{
      appSummary: boolean
      appRecent: boolean
      workerSummary: boolean
      workerRecent: boolean
    }>>`
      SELECT
        has_function_privilege('aivoya_app', 'app_private.agent_run_summary(uuid)', 'EXECUTE') AS "appSummary",
        has_function_privilege('aivoya_app', 'app_private.agent_run_recent(uuid,integer,text)', 'EXECUTE') AS "appRecent",
        has_function_privilege('aivoya_worker', 'app_private.agent_run_summary(uuid)', 'EXECUTE') AS "workerSummary",
        has_function_privilege('aivoya_worker', 'app_private.agent_run_recent(uuid,integer,text)', 'EXECUTE') AS "workerRecent"
    `
    expect(acl).toEqual({
      appSummary: true,
      appRecent: true,
      workerSummary: false,
      workerRecent: false,
    })
    await expect(worker.$queryRaw`SELECT * FROM app_private.agent_run_summary(${tenantA}::uuid)`)
      .rejects.toThrow(/permission denied/iu)
  })

  function transaction<T>(tenantId: string, callback: (tx: Parameters<Parameters<DatabaseClient['$transaction']>[0]>[0]) => Promise<T>) {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`
      return callback(tx)
    })
  }
})

function run(
  tenantId: string,
  agentId: string,
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED',
  startedAt: Date,
  safeErrorMessage: string | null = null,
) {
  const terminal = status !== 'RUNNING'
  return {
    id: randomUUID(), tenantId, agentId, actorKind: 'LONG_LIVED' as const,
    runKey: `read-${randomUUID()}`, chainId: randomUUID(), goal: 'Restricted read test.',
    status, businessOutcome: terminal ? status === 'SUCCEEDED' ? 'SUCCESS' as const : 'FAILURE' as const : null,
    profileVersion: '1.0.0', profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: '1.0.0',
    safeErrorMessage, startedAt, finishedAt: terminal ? startedAt : null,
  }
}
