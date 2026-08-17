import type { Prisma } from '../generated/prisma/client.js'
import { agentRunContentHash } from './agent-run-content-hash.js'

export class AgentReflectionStore {
  async recordNotEligible(tx: Prisma.TransactionClient, input: Readonly<{
    id: string
    tenantId: string
    runId: string
    summaryId: string
    reflectionKey: string
    eligibilityCode: string
    profileVersion: string
    tuningVersion: string
    generatedAt: Date
  }>) {
    const key = { tenantId: input.tenantId, runId: input.runId, reflectionKey: input.reflectionKey }
    const existing = await tx.agentReflection.findUnique({
      where: { tenantId_runId_reflectionKey: key },
    })
    if (existing) return { reflection: existing, deduplicated: true }
    try {
      const reflection = await tx.agentReflection.create({ data: {
        ...input, status: 'NOT_ELIGIBLE',
      } })
      return { reflection, deduplicated: false }
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentReflection.findUnique({
        where: { tenantId_runId_reflectionKey: key },
      })
      if (!raced) throw error
      return { reflection: raced, deduplicated: true }
    }
  }

  async recordCompleted(tx: Prisma.TransactionClient, input: Readonly<{
    id: string
    tenantId: string
    runId: string
    summaryId: string
    reflectionKey: string
    eligibilityCode: string
    generatorVersion: string
    profileVersion: string
    tuningVersion: string
    generatedAt: Date
    candidates: readonly Readonly<{
      id: string
      candidateKey: string
      candidate: Readonly<Record<string, unknown>>
      contentHash: string
    }>[]
  }>) {
    const duplicateKeys = new Set(input.candidates.map(({ candidateKey }) => candidateKey))
    if (duplicateKeys.size !== input.candidates.length) throw new TypeError('DUPLICATE_REFLECTION_CANDIDATE_KEY')
    if (input.candidates.some(({ candidate, contentHash }) => (
      agentRunContentHash(candidate) !== contentHash
    ))) throw new TypeError('AGENT_REFLECTION_CANDIDATE_HASH_MISMATCH')
    const key = { tenantId: input.tenantId, runId: input.runId, reflectionKey: input.reflectionKey }
    const existing = await tx.agentReflection.findUnique({
      where: { tenantId_runId_reflectionKey: key }, include: { _count: { select: { candidates: true } } },
    })
    if (existing) return {
      reflection: existing, candidateCount: existing._count.candidates, deduplicated: true,
    }
    try {
      const reflection = await tx.agentReflection.create({ data: {
        id: input.id, tenantId: input.tenantId, runId: input.runId,
        summaryId: input.summaryId, reflectionKey: input.reflectionKey,
        status: 'COMPLETED', eligibilityCode: input.eligibilityCode,
        generatorVersion: input.generatorVersion, profileVersion: input.profileVersion,
        tuningVersion: input.tuningVersion, generatedAt: input.generatedAt,
      } })
      if (input.candidates.length > 0) {
        await tx.agentReflectionCandidate.createMany({ data: input.candidates.map((candidate) => ({
          id: candidate.id, tenantId: input.tenantId, reflectionId: reflection.id,
          candidateKey: candidate.candidateKey,
          candidate: candidate.candidate as Prisma.InputJsonObject, contentHash: candidate.contentHash,
        })) })
      }
      return { reflection, candidateCount: input.candidates.length, deduplicated: false }
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentReflection.findUnique({
        where: { tenantId_runId_reflectionKey: key }, include: { _count: { select: { candidates: true } } },
      })
      if (!raced) throw error
      return { reflection: raced, candidateCount: raced._count.candidates, deduplicated: true }
    }
  }

  async loadCandidates(tx: Prisma.TransactionClient, reflectionId: string) {
    return await tx.agentReflectionCandidate.findMany({
      where: { reflectionId }, orderBy: { candidateKey: 'asc' },
    })
  }
}

function isUniqueViolation(error: unknown): error is { code: 'P2002' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
