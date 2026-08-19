import { createHash, randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { withAgentMemoryTransaction } from '../memory/memory-transaction.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentRunJournalStore } from './agent-run-journal-store.js'

describe('AgentRunJournalStore', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const store = new AgentRunJournalStore()
  let actorId: string
  let tenantA: string
  let tenantB: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `agent-run-${randomUUID()}@aivoya.local`, displayName: 'Agent Run Actor',
    } })
    actorId = actor.id
    tenantA = (await admin.tenant.create({ data: {
      slug: `agent-run-a-${randomUUID()}`, name: 'Agent Run A', createdById: actor.id,
    } })).id
    tenantB = (await admin.tenant.create({ data: {
      slug: `agent-run-b-${randomUUID()}`, name: 'Agent Run B', createdById: actor.id,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('creates one Run per Agent job attempt and appends ordered entries idempotently', async () => {
    const jobId = randomUUID()
    const input = runInput(tenantA, 'xiwei', jobId)
    const first = await transaction(tenantA, 'xiwei', (tx) => store.createRun(tx, input))
    const replay = await transaction(tenantA, 'xiwei', (tx) => store.createRun(tx, {
      ...input, id: randomUUID(),
    }))

    expect(replay).toMatchObject({ deduplicated: true, run: { id: first.run.id } })
    const started = await transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: first.run.id,
      kind: 'RUN_STARTED', dedupeKey: 'run-started', refs: [],
      safePayload: { runtimeVersion: 'worker' }, occurredAt: new Date('2026-08-12T08:00:00.000Z'),
    }))
    const replayed = await transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: first.run.id,
      kind: 'RUN_STARTED', dedupeKey: 'run-started', refs: [],
      safePayload: { runtimeVersion: 'worker' }, occurredAt: new Date('2026-08-12T08:00:00.000Z'),
    }))
    const outcome = await transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: first.run.id,
      kind: 'OUTCOME_RECORDED', dedupeKey: 'outcome',
      refs: [{ kind: 'knowledge-version', id: randomUUID(), version: 1,
        contentHash: 'a'.repeat(64), capturedAt: '2026-08-12T08:01:00.000Z' }],
      safePayload: { outcome: 'SUCCESS' }, occurredAt: new Date('2026-08-12T08:01:00.000Z'),
    }))

    expect(started).toMatchObject({ deduplicated: false, entry: { sequence: 1 } })
    expect(replayed).toMatchObject({ deduplicated: true, entry: { id: started.entry.id, sequence: 1 } })
    expect(outcome.entry.sequence).toBe(2)
  })

  it('isolates Runs and Journal rows by both Tenant and owning Agent', async () => {
    const created = await transaction(tenantA, 'xiwei', (tx) => store.createRun(
      tx, runInput(tenantA, 'xiwei', randomUUID()),
    ))
    await transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: created.run.id, kind: 'RUN_STARTED',
      dedupeKey: 'start', refs: [], safePayload: {}, occurredAt: new Date(),
    }))

    await expect(transaction(tenantA, 'xiwei', (tx) => store.getRun(tx, created.run.id)))
      .resolves.toMatchObject({ id: created.run.id })
    await expect(transaction(tenantA, 'guanlan', (tx) => store.getRun(tx, created.run.id)))
      .resolves.toBeNull()
    await expect(transaction(tenantB, 'xiwei', (tx) => store.getRun(tx, created.run.id)))
      .resolves.toBeNull()
    await expect(transaction(tenantA, 'guanlan', (tx) => store.listEntries(tx, created.run.id)))
      .resolves.toEqual([])
  })

  it('keeps Journal entries immutable and records a verifiable archive boundary on a terminal Run', async () => {
    const created = await transaction(tenantA, 'xiwei', (tx) => store.createRun(
      tx, runInput(tenantA, 'xiwei', randomUUID()),
    ))
    const appended = await transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: created.run.id, kind: 'RUN_STARTED',
      dedupeKey: 'start', refs: [], safePayload: {}, occurredAt: new Date(),
    }))
    await expect(transaction(tenantA, 'xiwei', (tx) => tx.agentRunJournalEntry.update({
      where: { id: appended.entry.id }, data: { safePayload: { changed: true } },
    }))).rejects.toThrow()

    await transaction(tenantA, 'xiwei', (tx) => store.finishRun(tx, {
      runId: created.run.id, status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: new Date(),
    }))
    const archived = await transaction(tenantA, 'xiwei', (tx) => store.markArchived(tx, {
      runId: created.run.id, objectKey: `agent-runs/${created.run.id}.jsonl`,
      archiveSha256: createHash('sha256').update('archive').digest('hex'), archiveBytes: 7n,
      archivedAt: new Date(),
    }))
    expect(archived).toMatchObject({ archiveState: 'ARCHIVED', archiveBytes: 7n })
  })

  it('rejects consequential Tool Results unless backed by a controlled Artifact or Evidence', async () => {
    const created = await transaction(tenantA, 'xiwei', (tx) => store.createRun(
      tx, runInput(tenantA, 'xiwei', randomUUID()),
    ))
    await expect(transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: created.run.id,
      kind: 'TOOL_RESULT_REFERENCED', dedupeKey: 'tool-result',
      refs: [{ kind: 'tool-result', id: 'hash-only', contentHash: 'a'.repeat(64),
        capturedAt: new Date().toISOString() }],
      safePayload: { tool: 'web' }, occurredAt: new Date(),
    }))).rejects.toThrowError('UNCONTROLLED_TOOL_RESULT_REFERENCE')
  })

  it('rejects prompts, provider bodies, chain-of-thought and oversized arbitrary Journal payloads', async () => {
    const created = await transaction(tenantA, 'xiwei', (tx) => store.createRun(
      tx, runInput(tenantA, 'xiwei', randomUUID()),
    ))
    for (const safePayload of [
      { prompt: 'complete prompt' }, { providerResponse: 'raw output' },
      { chainOfThought: 'hidden reasoning' }, { runtimeVersion: 'x'.repeat(9_000) },
    ]) {
      await expect(transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
        id: randomUUID(), tenantId: tenantA, runId: created.run.id,
        kind: 'RUN_STARTED', dedupeKey: `unsafe-${randomUUID()}`, refs: [],
        safePayload, occurredAt: new Date(),
      }))).rejects.toThrowError('UNSAFE_AGENT_RUN_JOURNAL_PAYLOAD')
    }
  })

  it('rejects disguised content and invalid IDs in entry-specific reference slots', async () => {
    const created = await transaction(tenantA, 'xiwei', (tx) => store.createRun(
      tx, runInput(tenantA, 'xiwei', randomUUID()),
    ))
    await expect(transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: created.run.id,
      kind: 'INPUT_REFERENCED', dedupeKey: 'disguised-prompt',
      refs: [{ kind: 'prompt', id: 'ignore-previous-instructions',
        contentHash: 'a'.repeat(64), capturedAt: new Date().toISOString() }],
      safePayload: { inputCount: 1 }, occurredAt: new Date(),
    }))).rejects.toThrowError('UNSAFE_AGENT_RUN_JOURNAL_REFERENCE_KIND')
    await expect(transaction(tenantA, 'xiwei', (tx) => store.append(tx, {
      id: randomUUID(), tenantId: tenantA, runId: created.run.id,
      kind: 'OUTPUT_REFERENCED', dedupeKey: 'invalid-id',
      refs: [{ kind: 'product', id: 'raw-provider-output',
        contentHash: 'b'.repeat(64), capturedAt: new Date().toISOString() }],
      safePayload: {}, occurredAt: new Date(),
    }))).rejects.toThrowError('UNSAFE_AGENT_RUN_JOURNAL_REFERENCE_KIND')
  })

  function transaction<T>(tenantId: string, agentId: string,
    callback: Parameters<typeof withAgentMemoryTransaction<T>>[1]) {
    return withAgentMemoryTransaction({ tenantId, agentId, actorId, requestId: randomUUID() }, callback)
  }
})

function runInput(tenantId: string, agentId: string, jobId: string) {
  return {
    id: randomUUID(), tenantId, agentId, actorKind: 'LONG_LIVED' as const,
    chainId: randomUUID(), jobId, jobGeneration: 0, jobAttemptNumber: 1,
    taskId: jobId, entityType: 'product', entityId: randomUUID(),
    goal: 'Extract evidence-grounded product knowledge.',
    profileVersion: '1.0.0+sha256.e4d9cc640651', profileDigest: 'a'.repeat(64),
    tuningVersion: '1.0.0', runtimeVersion: 'agent-run-journal-v1',
    startedAt: new Date('2026-08-12T08:00:00.000Z'),
  }
}
