import {
  AgentMemoryEventProjectionStore,
  getPrismaClient,
  type DatabaseClient,
  type Prisma,
} from '@aivoya/database'

import type {
  CorrectionProjectionReceipts,
  KnowledgeCorrectionEvent,
  XiweiCorrectionSource,
  XiweiCorrectionSourceLoader,
} from './xiwei-correction-projector.js'

export class PrismaXiweiCorrectionProjectionDependencies
implements CorrectionProjectionReceipts, XiweiCorrectionSourceLoader {
  private readonly store: AgentMemoryEventProjectionStore
  private readonly database: DatabaseClient
  private readonly leaseOwner: string

  constructor(input: Readonly<{
    database?: DatabaseClient
    store?: AgentMemoryEventProjectionStore
    leaseOwner: string
  }>) {
    this.database = input.database ?? getPrismaClient()
    this.store = input.store ?? new AgentMemoryEventProjectionStore()
    this.leaseOwner = input.leaseOwner
  }

  claim(event: KnowledgeCorrectionEvent, agentId: string) {
    return this.transaction(event, agentId, (tx) => this.store.claim(tx, {
      tenantId: event.tenantId,
      sourceEventId: event.eventId,
      agentId,
      admissionRuleId: 'legacy-xiwei-correction', candidateKey: 'legacy-single-candidate',
      profileVersion: '0.0.0+sha256.000000000000', profileDigest: '0'.repeat(64),
      tuningVersion: '0.0.0', importanceThreshold: 1,
      adapterId: 'legacy-xiwei-correction', adapterVersion: '0.0.0',
      evidenceAuthorityId: 'knowledge-evidence',
      leaseOwner: this.leaseOwner,
      now: new Date(),
    }))
  }

  complete(event: KnowledgeCorrectionEvent, agentId: string, memoryRecordId: string) {
    return this.transaction(event, agentId, (tx) => this.store.complete(tx, {
      sourceEventId: event.eventId,
      agentId,
      tenantId: event.tenantId, admissionRuleId: 'legacy-xiwei-correction',
      candidateKey: 'legacy-single-candidate',
      memoryRecordId,
    }))
  }

  fail(event: KnowledgeCorrectionEvent, agentId: string, failureCode: string) {
    return this.transaction(event, agentId, (tx) => this.store.fail(tx, {
      sourceEventId: event.eventId,
      agentId,
      tenantId: event.tenantId, admissionRuleId: 'legacy-xiwei-correction',
      candidateKey: 'legacy-single-candidate',
      failureCode,
    }))
  }

  ignore(event: KnowledgeCorrectionEvent, agentId: string, reason: string) {
    return this.transaction(event, agentId, (tx) => this.store.ignore(tx, {
      sourceEventId: event.eventId,
      agentId,
      tenantId: event.tenantId, admissionRuleId: 'legacy-xiwei-correction',
      candidateKey: 'legacy-single-candidate',
      reason,
    }))
  }

  load(event: KnowledgeCorrectionEvent): Promise<XiweiCorrectionSource | null> {
    return this.transaction(event, 'xiwei', async (tx) => {
      const stored = await tx.systemEvent.findFirst({ where: {
        tenantId: event.tenantId,
        eventId: event.eventId,
        name: 'knowledge.updated',
        aggregateType: 'knowledge_entry',
      } })
      if (!stored || !isRecord(stored.publicPayload)) return null
      const beforeVersionId = stringValue(stored.publicPayload.beforeVersionId)
      const afterVersionId = stringValue(stored.publicPayload.versionId)
      if (!beforeVersionId || !afterVersionId || stored.publicPayload.origin !== 'HUMAN_REVISED') return null
      const [before, after, entry] = await Promise.all([
        tx.knowledgeVersion.findFirst({ where: { id: beforeVersionId, entryId: stored.aggregateId } }),
        tx.knowledgeVersion.findFirst({
          where: { id: afterVersionId, entryId: stored.aggregateId },
          include: { evidence: { orderBy: { id: 'asc' } } },
        }),
        tx.knowledgeEntry.findUnique({
          where: { id: stored.aggregateId },
          include: { product: { select: { id: true, name: true, description: true } } },
        }),
      ])
      if (!before || !after || !entry || entry.productId !== stringValue(stored.publicPayload.productId)) return null
      return {
        productId: entry.product.id,
        productCategory: productCategory(entry.product.name),
        productAttributes: productAttributes(entry.product.description),
        before: { id: before.id, origin: before.origin, title: before.title, body: before.body },
        after: { id: after.id, origin: after.origin, title: after.title, body: after.body },
        evidenceRefs: after.evidence.map(({ id }) => `knowledge-evidence:${id}`),
      }
    })
  }

  private transaction<T>(
    event: KnowledgeCorrectionEvent,
    agentId: string,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${event.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.agent_id', ${agentId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${event.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${event.eventId}, true)`
      return callback(tx)
    })
  }
}

function productCategory(name: string): string {
  const normalized = name.normalize('NFKC').toLowerCase()
    .replace(/[^a-z0-9\p{Script=Han}]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 160)
  return normalized || 'uncategorized-product'
}

function productAttributes(description: string | null): readonly string[] {
  if (!description) return []
  return description.normalize('NFKC').split(/[^a-zA-Z0-9\p{Script=Han}]+/u)
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length >= 3)
    .slice(0, 20)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}
