import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { withAgentMemoryTransaction } from '../memory/memory-transaction.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentReflectionStore } from './agent-reflection-store.js'
import { agentRunContentHash } from './agent-run-content-hash.js'
import { AgentRunJournalStore } from './agent-run-journal-store.js'
import { AgentRunSummaryStore } from './agent-run-summary-store.js'

describe('AgentReflectionStore', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const journals = new AgentRunJournalStore()
  const summaries = new AgentRunSummaryStore()
  const reflections = new AgentReflectionStore()
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `reflection-${randomUUID()}@aivoya.local`, displayName: 'Reflection Actor',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `reflection-${randomUUID()}`, name: 'Reflection Tenant', createdById: actor.id,
    } })).id
  })
  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('stores an immutable eligibility receipt and 0..N candidates idempotently', async () => {
    const run = await transaction((tx) => journals.createRun(tx, {
      id: randomUUID(), tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', chainId: randomUUID(),
      runKey: `manual:${randomUUID()}`, goal: 'Parse.', profileVersion: '1.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1', startedAt: new Date(),
    }))
    await transaction((tx) => journals.finishRun(tx, {
      runId: run.run.id, status: 'FAILED', businessOutcome: 'FAILURE', finishedAt: new Date(),
    }))
    const summaryBase = { status: 'FAILED' }
    const summaryHash = agentRunContentHash(summaryBase)
    const summary = await transaction((tx) => summaries.record(tx, {
      id: randomUUID(), tenantId, runId: run.run.id, kind: 'FINAL', summaryKey: 'final',
      summaryVersion: '1.0.0', summary: { ...summaryBase, contentHash: summaryHash }, contentHash: summaryHash,
      sourceManifestHash: 'c'.repeat(64), fromSequence: 1, toSequence: 2,
      majorEvent: false, generatedAt: new Date(),
    }))
    const candidate = { candidateKey: 'evidence-grounding', guidance: 'Verify current Evidence.' }
    const input = {
      id: randomUUID(), tenantId, runId: run.run.id, summaryId: summary.summary.id,
      reflectionKey: 'final', eligibilityCode: 'IMPORTANT_FAILURE', generatorVersion: '1.0.0',
      profileVersion: '1.0.0', tuningVersion: '1.0.0', generatedAt: new Date(),
      candidates: [{ id: randomUUID(), candidateKey: 'evidence-grounding',
        candidate, contentHash: agentRunContentHash(candidate) }],
    }
    const first = await transaction((tx) => reflections.recordCompleted(tx, input))
    const replay = await transaction((tx) => reflections.recordCompleted(tx, {
      ...input, id: randomUUID(), candidates: input.candidates.map((candidate) => ({ ...candidate, id: randomUUID() })),
    }))

    expect(first).toMatchObject({ deduplicated: false, candidateCount: 1 })
    expect(replay).toMatchObject({ deduplicated: true, reflection: { id: input.id }, candidateCount: 1 })
    await expect(transaction((tx) => reflections.loadCandidates(tx, input.id))).resolves.toEqual([
      expect.objectContaining({ candidateKey: 'evidence-grounding' }),
    ])
  })

  it('rejects a Reflection that points at another Run summary', async () => {
    const first = await transaction((tx) => journals.createRun(tx, {
      id: randomUUID(), tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', chainId: randomUUID(),
      runKey: `manual:${randomUUID()}`, goal: 'First.', profileVersion: '1.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1', startedAt: new Date(),
    }))
    const second = await transaction((tx) => journals.createRun(tx, {
      id: randomUUID(), tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', chainId: randomUUID(),
      runKey: `manual:${randomUUID()}`, goal: 'Second.', profileVersion: '1.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1', startedAt: new Date(),
    }))
    const summaryBody = { status: 'FAILED' }
    const summaryContentHash = agentRunContentHash(summaryBody)
    const summary = await transaction((tx) => summaries.record(tx, {
      id: randomUUID(), tenantId, runId: first.run.id, kind: 'FINAL', summaryKey: 'final',
      summaryVersion: '1.0.0', summary: { ...summaryBody, contentHash: summaryContentHash }, contentHash: summaryContentHash,
      sourceManifestHash: 'c'.repeat(64), fromSequence: 1, toSequence: 1, majorEvent: false, generatedAt: new Date(),
    }))
    await expect(transaction((tx) => reflections.recordCompleted(tx, {
      id: randomUUID(), tenantId, runId: second.run.id, summaryId: summary.summary.id,
      reflectionKey: 'final', eligibilityCode: 'IMPORTANT_FAILURE', generatorVersion: '1.0.0',
      profileVersion: '1.0.0', tuningVersion: '1.0.0', generatedAt: new Date(), candidates: [],
    }))).rejects.toThrow()
  })

  function transaction<T>(callback: Parameters<typeof withAgentMemoryTransaction<T>>[1]) {
    return withAgentMemoryTransaction({ tenantId, agentId: 'xiwei', actorId, requestId: randomUUID() }, callback)
  }
})
