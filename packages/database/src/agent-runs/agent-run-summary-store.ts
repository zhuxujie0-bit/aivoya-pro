import type { Prisma } from '../generated/prisma/client.js'
import { agentRunContentHash } from './agent-run-content-hash.js'

export class AgentRunSummaryStore {
  async record(tx: Prisma.TransactionClient, input: Readonly<{
    id: string
    tenantId: string
    runId: string
    kind: 'PHASE' | 'FINAL'
    summaryKey: string
    summaryVersion: string
    summary: Readonly<Record<string, unknown>>
    contentHash: string
    sourceManifestHash: string
    fromSequence: number
    toSequence: number
    majorEvent: boolean
    generatedAt: Date
  }>) {
    const { contentHash, ...hashableSummary } = input.summary
    if (contentHash !== input.contentHash
      || agentRunContentHash(hashableSummary) !== input.contentHash) {
      throw new TypeError('AGENT_RUN_SUMMARY_HASH_MISMATCH')
    }
    const key = { tenantId: input.tenantId, runId: input.runId, summaryKey: input.summaryKey }
    const existing = await tx.agentRunSummary.findUnique({
      where: { tenantId_runId_summaryKey: key },
    })
    if (existing) return { summary: existing, deduplicated: true }
    try {
      const summary = await tx.agentRunSummary.create({ data: {
        ...input, summary: input.summary as Prisma.InputJsonObject,
      } })
      return { summary, deduplicated: false }
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentRunSummary.findUnique({
        where: { tenantId_runId_summaryKey: key },
      })
      if (!raced) throw error
      return { summary: raced, deduplicated: true }
    }
  }

  async archiveEligible(tx: Prisma.TransactionClient, runId: string): Promise<boolean> {
    const run = await tx.agentRun.findUnique({ where: { id: runId }, select: { status: true } })
    if (!run || run.status === 'RUNNING') return false
    return await tx.agentRunSummary.count({ where: { runId, kind: 'FINAL' } }) === 1
  }
}

function isUniqueViolation(error: unknown): error is { code: 'P2002' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
