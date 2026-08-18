import type { Prisma } from '../generated/prisma/client.js'
import type { AgentRunJournalStore } from './agent-run-journal-store.js'
import { agentRunContentHash } from './agent-run-content-hash.js'

export class AgentRunContextManifestStore {
  constructor(private readonly journals: AgentRunJournalStore) {}

  async record(tx: Prisma.TransactionClient, input: Readonly<{
    id: string
    tenantId: string
    runId: string
    contextKey: string
    manifest: Readonly<Record<string, unknown>>
    manifestHash: string
    capturedAt: Date
  }>) {
    const { contextHash, ...hashableManifest } = input.manifest
    if (contextHash !== input.manifestHash
      || agentRunContentHash(hashableManifest) !== input.manifestHash) {
      throw new TypeError('AGENT_RUN_CONTEXT_HASH_MISMATCH')
    }
    const run = await tx.agentRun.findUnique({
      where: { id: input.runId }, select: { tenantId: true, agentId: true },
    })
    if (!run || input.manifest.runId !== input.runId
      || input.manifest.tenantId !== run.tenantId || input.manifest.agentId !== run.agentId) {
      throw new TypeError('AGENT_RUN_CONTEXT_IDENTITY_MISMATCH')
    }
    const key = { tenantId: input.tenantId, runId: input.runId, contextKey: input.contextKey }
    const existing = await tx.agentRunContextManifest.findUnique({
      where: { tenantId_runId_contextKey: key },
    })
    if (existing) return { manifest: existing, deduplicated: true }
    let manifest
    try {
      manifest = await tx.agentRunContextManifest.create({ data: {
        id: input.id, tenantId: input.tenantId, runId: input.runId,
        contextKey: input.contextKey, manifest: input.manifest as Prisma.InputJsonObject,
        manifestHash: input.manifestHash, capturedAt: input.capturedAt,
      } })
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentRunContextManifest.findUnique({
        where: { tenantId_runId_contextKey: key },
      })
      if (!raced) throw error
      return { manifest: raced, deduplicated: true }
    }
    await this.journals.append(tx, {
      id: input.id,
      tenantId: input.tenantId,
      runId: input.runId,
      kind: 'CONTEXT_PREPARED',
      dedupeKey: `context:${input.contextKey}`,
      refs: [{
        kind: 'context-manifest', id: manifest.id, contentHash: input.manifestHash,
        capturedAt: input.capturedAt.toISOString(),
      }],
      safePayload: { contextKey: input.contextKey },
      occurredAt: input.capturedAt,
    })
    return { manifest, deduplicated: false }
  }
}

function isUniqueViolation(error: unknown): error is { code: 'P2002' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
