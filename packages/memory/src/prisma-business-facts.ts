import { withAgentMemoryTransaction } from '@aivoya/database'

import type { BusinessFactSource } from './business-facts.js'
import type { BusinessFact, MemoryAccessContext } from './contracts.js'

export class PrismaBusinessFactSource implements BusinessFactSource {
  async load(context: MemoryAccessContext, input: {
    goal: string
    entity?: { type: string; id: string }
    projectId?: string
    taskId?: string
    maxItems: number
  }): Promise<readonly BusinessFact[]> {
    if (!Number.isInteger(input.maxItems) || input.maxItems < 1 || input.maxItems > 100) {
      throw new RangeError('Business fact limit must be 1..100')
    }
    if (!input.entity || input.entity.type !== 'product') return []
    return withAgentMemoryTransaction({
      tenantId: context.tenantId,
      agentId: context.agentId,
      actorId: context.actorId,
      requestId: context.requestId,
    }, async (tx) => {
      const product = await tx.product.findUnique({ where: { id: input.entity!.id } })
      if (!product || product.status !== 'ACTIVE') return []
      const facts: BusinessFact[] = [{
        id: product.id,
        kind: 'PRODUCT',
        text: [product.name, product.description].filter(Boolean).join(': '),
        occurredAt: product.updatedAt.toISOString(),
        evidenceRefs: [],
        priority: 100,
      }]
      if (facts.length >= input.maxItems) return facts

      const entries = await tx.knowledgeEntry.findMany({
        where: { productId: product.id, status: 'ACTIVE', deletedAt: null, currentVersionNumber: { gt: 0 } },
        orderBy: [{ dimension: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }],
      })
      for (const entry of entries) {
        const version = await tx.knowledgeVersion.findUnique({
          where: { tenantId_entryId_versionNumber: {
            tenantId: context.tenantId,
            entryId: entry.id,
            versionNumber: entry.currentVersionNumber,
          } },
          include: { evidence: { orderBy: [{ confidence: 'desc' }, { id: 'asc' }] } },
        })
        if (!version) continue
        facts.push({
          id: version.id,
          kind: 'KNOWLEDGE_FACT',
          text: `${version.title}: ${version.body}`,
          occurredAt: version.createdAt.toISOString(),
          evidenceRefs: version.evidence.map(({ id }) => `knowledge-evidence:${id}`),
          priority: version.confidence,
        })
        if (facts.length >= input.maxItems) break
      }
      return facts
    })
  }
}

