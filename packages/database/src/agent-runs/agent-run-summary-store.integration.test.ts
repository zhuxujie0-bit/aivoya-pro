import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { withAgentMemoryTransaction } from '../memory/memory-transaction.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentRunJournalStore } from './agent-run-journal-store.js'
import { AgentRunSummaryStore } from './agent-run-summary-store.js'
import { agentRunContentHash } from './agent-run-content-hash.js'

describe('AgentRunSummaryStore', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const journals = new AgentRunJournalStore()
  const summaries = new AgentRunSummaryStore()
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `run-summary-${randomUUID()}@aivoya.local`, displayName: 'Summary Actor',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `summary-${randomUUID()}`, name: 'Summary Tenant', createdById: actor.id,
    } })).id
  })
  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('stores one immutable FINAL summary per Run and excludes live Runs from archive eligibility', async () => {
    const run = await transaction((tx) => journals.createRun(tx, {
      id: randomUUID(), tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED',
      chainId: randomUUID(), runKey: `manual:${randomUUID()}`, goal: 'Parse product.',
      profileVersion: '1.0.0', profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0',
      runtimeVersion: 'journal-v1', startedAt: new Date(),
    }))
    const summaryBase = { status: 'SUCCEEDED' }
    const contentHash = agentRunContentHash(summaryBase)
    const input = {
      id: randomUUID(), tenantId, runId: run.run.id, kind: 'FINAL' as const,
      summaryKey: 'final', summaryVersion: '1.0.0', summary: { ...summaryBase, contentHash },
      contentHash, sourceManifestHash: 'c'.repeat(64),
      fromSequence: 1, toSequence: 2, majorEvent: false, generatedAt: new Date(),
    }
    const first = await transaction((tx) => summaries.record(tx, input))
    const replay = await transaction((tx) => summaries.record(tx, { ...input, id: randomUUID() }))
    expect(first).toMatchObject({ deduplicated: false })
    expect(replay).toMatchObject({ deduplicated: true, summary: { id: input.id } })
    await expect(transaction((tx) => summaries.archiveEligible(tx, run.run.id))).resolves.toBe(false)

    await transaction((tx) => journals.finishRun(tx, {
      runId: run.run.id, status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: new Date(),
    }))
    await expect(transaction((tx) => summaries.archiveEligible(tx, run.run.id))).resolves.toBe(true)
  })

  function transaction<T>(callback: Parameters<typeof withAgentMemoryTransaction<T>>[1]) {
    return withAgentMemoryTransaction({ tenantId, agentId: 'xiwei', actorId, requestId: randomUUID() }, callback)
  }
})
