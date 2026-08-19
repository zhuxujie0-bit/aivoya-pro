import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { withAgentMemoryTransaction } from '../memory/memory-transaction.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentRunContextManifestStore } from './agent-run-context-manifest-store.js'
import { agentRunContentHash } from './agent-run-content-hash.js'
import { AgentRunJournalStore } from './agent-run-journal-store.js'

describe('AgentRunContextManifestStore', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const journals = new AgentRunJournalStore()
  const manifests = new AgentRunContextManifestStore(journals)
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `context-manifest-${randomUUID()}@aivoya.local`, displayName: 'Context Actor',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `context-${randomUUID()}`, name: 'Context Tenant', createdById: actor.id,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('persists a manifest and its Journal reference atomically and idempotently', async () => {
    const run = await transaction((tx) => journals.createRun(tx, {
      id: randomUUID(), tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED',
      chainId: randomUUID(), runKey: `manual:${randomUUID()}`, goal: 'Parse product.',
      profileVersion: '1.0.0', profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0',
      runtimeVersion: 'journal-v1', startedAt: new Date(),
    }))
    const manifestId = randomUUID()
    const manifestBase = {
      runId: run.run.id, tenantId, agentId: 'xiwei',
      manifestVersion: '1.0.0', capturedAt: '2026-08-12T09:00:00.000Z',
      businessFacts: [{ id: 'fact-1', contentHash: 'b'.repeat(64) }],
      recalledMemories: [{ id: 'memory-1', contentHash: 'c'.repeat(64) }],
    }
    const manifestHash = agentRunContentHash(manifestBase)
    const manifest = { ...manifestBase, contextHash: manifestHash }
    const first = await transaction((tx) => manifests.record(tx, {
      id: manifestId, tenantId, runId: run.run.id, contextKey: 'initial',
      manifest, manifestHash, capturedAt: new Date(manifest.capturedAt),
    }))
    const replay = await transaction((tx) => manifests.record(tx, {
      id: randomUUID(), tenantId, runId: run.run.id, contextKey: 'initial',
      manifest, manifestHash, capturedAt: new Date(manifest.capturedAt),
    }))

    expect(first).toMatchObject({ deduplicated: false, manifest: { id: manifestId } })
    expect(replay).toMatchObject({ deduplicated: true, manifest: { id: manifestId } })
    await expect(transaction((tx) => journals.listEntries(tx, run.run.id))).resolves.toEqual([
      expect.objectContaining({ kind: 'CONTEXT_PREPARED', refs: [expect.objectContaining({
        kind: 'context-manifest', id: manifestId, contentHash: manifestHash,
      })] }),
    ])
  })

  function transaction<T>(callback: Parameters<typeof withAgentMemoryTransaction<T>>[1]) {
    return withAgentMemoryTransaction({
      tenantId, agentId: 'xiwei', actorId, requestId: randomUUID(),
    }, callback)
  }
})
