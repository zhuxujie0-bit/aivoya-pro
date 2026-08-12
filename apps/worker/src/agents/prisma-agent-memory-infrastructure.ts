import {
  AgentMemoryEventEvaluationStore,
  AgentMemoryEventProjectionStore,
  getPrismaClient,
  type DatabaseClient,
  type MemoryEventCandidateKey,
  type MemoryEventCandidatePolicy,
  type MemoryEventEvaluationKey,
  type Prisma,
} from '@aivoya/database'

import type { UnifiedSystemEvent } from './memory-profile.js'
import type { RegisteredMemoryEventSource } from './memory-event-projector-coordinator.js'
import type { KnowledgeCorrectionSource, KnowledgeCorrectionSourceLoader } from './knowledge-correction-memory-adapter.js'
import type { KnowledgeEvidenceVerifier } from './knowledge-evidence-authority.js'
import type { RunReflectionCandidateSource } from './run-reflection-memory-adapter.js'
import type { RunSummaryEvidenceVerifier } from './run-journal-evidence-authority.js'
import type { ExperienceCandidate } from './memory-profile.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export class PrismaAgentMemoryReceipts {
  private readonly evaluations = new AgentMemoryEventEvaluationStore()
  private readonly candidates = new AgentMemoryEventProjectionStore()

  constructor(
    private readonly leaseOwner: string,
    private readonly database: DatabaseClient = getPrismaClient(),
  ) {}

  claimEvaluation(input: MemoryEventEvaluationKey & Readonly<{ leaseOwner: string; now: Date }>) {
    return this.transaction(input, (tx) => this.evaluations.claim(tx, input))
  }
  enumerateEvaluation(input: MemoryEventEvaluationKey & Readonly<{
    candidateCount: number
    candidateManifestHash: string
  }>) {
    return this.transaction(input, (tx) => this.evaluations.enumerated(tx, input))
  }
  failEvaluation(input: MemoryEventEvaluationKey & Readonly<{ failureCode: string }>) {
    return this.transaction(input, (tx) => this.evaluations.fail(tx, input))
  }
  claimCandidate(input: MemoryEventCandidateKey & MemoryEventCandidatePolicy & Readonly<{
    leaseOwner: string
    now: Date
  }>) {
    return this.transaction(input, (tx) => this.candidates.claim(tx, input))
  }
  completeCandidate(input: MemoryEventCandidateKey & Readonly<{ memoryRecordId: string }>) {
    return this.transaction(input, (tx) => this.candidates.complete(tx, input))
  }
  ignoreCandidate(input: MemoryEventCandidateKey & Readonly<{ reason: string }>) {
    return this.transaction(input, (tx) => this.candidates.ignore(tx, input))
  }
  failCandidate(input: MemoryEventCandidateKey & Readonly<{ failureCode: string }>) {
    return this.transaction(input, (tx) => this.candidates.fail(tx, input))
  }

  projectorDependencies() {
    return {
      evaluations: {
        claim: (input: Parameters<this['claimEvaluation']>[0]) => this.claimEvaluation(input),
        enumerated: (input: Parameters<this['enumerateEvaluation']>[0]) => this.enumerateEvaluation(input),
        fail: (input: Parameters<this['failEvaluation']>[0]) => this.failEvaluation(input),
      },
      candidates: {
        claim: (input: Parameters<this['claimCandidate']>[0]) => this.claimCandidate(input),
        complete: (input: Parameters<this['completeCandidate']>[0]) => this.completeCandidate(input),
        ignore: (input: Parameters<this['ignoreCandidate']>[0]) => this.ignoreCandidate(input),
        fail: (input: Parameters<this['failCandidate']>[0]) => this.failCandidate(input),
      },
      leaseOwner: this.leaseOwner,
    }
  }

  private transaction<T>(
    input: Pick<MemoryEventEvaluationKey, 'tenantId' | 'agentId' | 'sourceEventId'>,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.database.$transaction(async (tx) => {
      await setContext(tx, input.tenantId, input.agentId, SYSTEM_ACTOR_ID, input.sourceEventId)
      return callback(tx)
    })
  }
}

export class PrismaAgentMemoryEventSource implements RegisteredMemoryEventSource {
  constructor(private readonly database: DatabaseClient = getPrismaClient()) {}

  listEvents(input: Parameters<RegisteredMemoryEventSource['listEvents']>[0]) {
    return this.database.$transaction(async (tx) => {
      await setContext(tx, input.tenantId, input.agentId, SYSTEM_ACTOR_ID, input.tenantId)
      const rows = await tx.$queryRaw<Array<{
        eventId: string
        actorId: string | null
        occurredAt: Date
        name: string
        aggregateType: string
        aggregateId: string
        publicPayload: unknown
      }>>`
        SELECT se.event_id AS "eventId", se.actor_id AS "actorId",
               se.occurred_at AS "occurredAt", se.name,
               se.aggregate_type AS "aggregateType", se.aggregate_id AS "aggregateId",
               se.public_payload AS "publicPayload"
        FROM system_events se
        LEFT JOIN agent_memory_event_evaluations ev
          ON ev.tenant_id = se.tenant_id AND ev.source_event_id = se.event_id
         AND ev.agent_id = ${input.agentId} AND ev.adapter_id = ${input.adapterId}
         AND ev.adapter_version = ${input.adapterVersion}
        WHERE se.tenant_id = ${input.tenantId}::uuid
          AND se.name = ${input.eventName} AND se.aggregate_type = ${input.aggregateType}
          AND se.expires_at > CURRENT_TIMESTAMP
          AND (
            ev.id IS NULL OR ev.status IN ('FAILED', 'PROCESSING')
            OR (
              ev.status = 'ENUMERATED' AND ev.candidate_count IS NOT NULL
              AND (
                SELECT COUNT(*) FROM agent_memory_event_projections cp
                WHERE cp.tenant_id = se.tenant_id AND cp.source_event_id = se.event_id
                  AND cp.agent_id = ${input.agentId} AND cp.adapter_id = ${input.adapterId}
                  AND cp.adapter_version = ${input.adapterVersion}
              ) < ev.candidate_count
            )
            OR EXISTS (
              SELECT 1 FROM agent_memory_event_projections cp
              WHERE cp.tenant_id = se.tenant_id AND cp.source_event_id = se.event_id
                AND cp.agent_id = ${input.agentId} AND cp.adapter_id = ${input.adapterId}
                AND cp.adapter_version = ${input.adapterVersion}
                AND cp.status IN ('FAILED', 'PROCESSING')
            )
          )
        ORDER BY se.stream_id ASC LIMIT ${input.limit}
      `
      return rows.flatMap((row): UnifiedSystemEvent[] => isRecord(row.publicPayload) ? [{
        tenantId: input.tenantId, eventId: row.eventId, actorId: row.actorId ?? SYSTEM_ACTOR_ID,
        occurredAt: row.occurredAt, name: row.name, aggregateType: row.aggregateType,
        aggregateId: row.aggregateId, publicPayload: row.publicPayload,
      }] : [])
    })
  }
}

export class PrismaKnowledgeMemoryData
implements KnowledgeCorrectionSourceLoader, KnowledgeEvidenceVerifier {
  constructor(
    private readonly agentId: string,
    private readonly database: DatabaseClient = getPrismaClient(),
  ) {}

  loadCorrection(event: UnifiedSystemEvent): Promise<KnowledgeCorrectionSource | null> {
    return this.database.$transaction(async (tx) => {
      await setContext(tx, event.tenantId, this.agentId, event.actorId, event.eventId)
      const stored = await tx.systemEvent.findFirst({ where: {
        tenantId: event.tenantId, eventId: event.eventId,
        name: 'knowledge.updated', aggregateType: 'knowledge_entry', aggregateId: event.aggregateId,
      } })
      if (!stored || !isRecord(stored.publicPayload)) return null
      const beforeVersionId = stringValue(stored.publicPayload.beforeVersionId)
      const afterVersionId = stringValue(stored.publicPayload.versionId)
      if (!beforeVersionId || !afterVersionId || stored.publicPayload.origin !== 'HUMAN_REVISED') return null
      const [before, after, entry] = await Promise.all([
        tx.knowledgeVersion.findFirst({ where: { id: beforeVersionId, entryId: stored.aggregateId } }),
        tx.knowledgeVersion.findFirst({ where: { id: afterVersionId, entryId: stored.aggregateId }, include: { evidence: true } }),
        tx.knowledgeEntry.findUnique({ where: { id: stored.aggregateId }, include: { product: true } }),
      ])
      if (!before || !after || !entry || entry.productId !== stringValue(stored.publicPayload.productId)) return null
      return {
        productId: entry.product.id, productCategory: productCategory(entry.product.name),
        productAttributes: productAttributes(entry.product.description),
        before: { id: before.id, origin: before.origin, body: before.body },
        after: { id: after.id, origin: after.origin, body: after.body },
        evidenceRefs: after.evidence.map(({ id }) => `knowledge-evidence:${id}`),
      }
    })
  }

  verifyKnowledgeEvidence(input: Parameters<KnowledgeEvidenceVerifier['verifyKnowledgeEvidence']>[0]) {
    return this.database.$transaction(async (tx) => {
      await setContext(tx, input.tenantId, this.agentId, SYSTEM_ACTOR_ID, input.sourceEventId)
      const event = await tx.systemEvent.findFirst({ where: {
        tenantId: input.tenantId, eventId: input.sourceEventId,
        name: 'knowledge.updated', aggregateType: 'knowledge_entry', expiresAt: { gt: new Date() },
      } })
      if (!event || !isRecord(event.publicPayload)) return false
      const versionId = stringValue(event.publicPayload.versionId)
      if (!versionId) return false
      const count = await tx.knowledgeEvidence.count({ where: {
        tenantId: input.tenantId, knowledgeVersionId: versionId, id: { in: [...input.evidenceIds] },
        knowledgeVersion: { entryId: event.aggregateId }, productFile: { status: { not: 'DELETED' } },
      } })
      return count === new Set(input.evidenceIds).size
    })
  }
}

export class PrismaRunReflectionMemoryData
implements RunReflectionCandidateSource, RunSummaryEvidenceVerifier {
  constructor(
    private readonly agentId: string,
    private readonly database: DatabaseClient = getPrismaClient(),
  ) {}

  loadReflectionCandidates(event: UnifiedSystemEvent): Promise<readonly ExperienceCandidate[]> {
    return this.database.$transaction(async (tx) => {
      await setContext(tx, event.tenantId, this.agentId, event.actorId, event.eventId)
      const reflection = await tx.agentReflection.findFirst({ where: {
        tenantId: event.tenantId, id: event.aggregateId, status: 'COMPLETED',
        run: { agentId: this.agentId },
      }, include: { candidates: { orderBy: { candidateKey: 'asc' } } } })
      if (!reflection) return []
      return reflection.candidates.flatMap(({ candidate, candidateKey }): ExperienceCandidate[] => {
        if (!isExperienceCandidate(candidate) || candidate.candidateKey !== candidateKey) return []
        return [candidate]
      })
    })
  }

  verifyRunSummaryEvidence(input: Parameters<RunSummaryEvidenceVerifier['verifyRunSummaryEvidence']>[0]) {
    return this.database.$transaction(async (tx) => {
      await setContext(tx, input.tenantId, input.agentId, SYSTEM_ACTOR_ID, input.sourceEventId)
      const event = await tx.systemEvent.findFirst({ where: {
        tenantId: input.tenantId, eventId: input.sourceEventId,
        name: 'agent.reflection.completed', aggregateType: 'agent_reflection', expiresAt: { gt: new Date() },
      } })
      if (!event) return false
      const reflection = await tx.agentReflection.findFirst({ where: {
        tenantId: input.tenantId, id: event.aggregateId, status: 'COMPLETED',
        run: { agentId: input.agentId }, summaryId: { in: [...input.summaryIds] },
      } })
      return reflection !== null && input.summaryIds.length === 1
    })
  }
}

async function setContext(
  tx: Prisma.TransactionClient, tenantId: string, agentId: string, actorId: string, requestId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
  await tx.$queryRaw`SELECT set_config('app.agent_id', ${agentId}, true)`
  await tx.$queryRaw`SELECT set_config('app.actor_id', ${actorId}, true)`
  await tx.$queryRaw`SELECT set_config('app.request_id', ${requestId}, true)`
}

function productCategory(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9\p{Script=Han}]+/gu, '-')
    .replace(/^-+|-+$/gu, '').slice(0, 160) || 'uncategorized-product'
}

function productAttributes(description: string | null): readonly string[] {
  return (description ?? '').normalize('NFKC').split(/[^a-zA-Z0-9\p{Script=Han}]+/u)
    .map((value) => value.trim().toLowerCase()).filter((value) => value.length >= 3).slice(0, 20)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function isExperienceCandidate(value: unknown): value is ExperienceCandidate {
  if (!isRecord(value)) return false
  return typeof value.candidateKey === 'string' && typeof value.admissionRuleId === 'string'
    && typeof value.transferableGuidance === 'string' && typeof value.importance === 'number'
    && Array.isArray(value.evidenceRefs) && value.evidenceRefs.every((item) => typeof item === 'string')
    && (value.scope === 'TASK' || value.scope === 'AGENT' || value.scope === 'PROJECT' || value.scope === 'TENANT')
    && (value.reason === 'HUMAN_CORRECTION' || value.reason === 'REAL_OUTCOME'
      || value.reason === 'IMPORTANT_SUCCESS' || value.reason === 'IMPORTANT_FAILURE'
      || value.reason === 'ANOMALY' || value.reason === 'HIGH_VALUE_DECISION')
    && isRecord(value.metadata)
}
