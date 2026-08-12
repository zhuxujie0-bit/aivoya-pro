import type { MemoryGateway } from '@aivoya/memory'

import { CORE_AGENTS } from './agent-catalog.js'

export type KnowledgeCorrectionEvent = Readonly<{
  tenantId: string
  eventId: string
  actorId: string
  occurredAt: Date
}>

export type CorrectionProjectionClaim =
  | Readonly<{ status: 'CLAIMED' }>
  | Readonly<{ status: 'COMPLETED'; memoryId: string }>
  | Readonly<{ status: 'IGNORED' }>
  | Readonly<{ status: 'BUSY' }>

export interface CorrectionProjectionReceipts {
  claim(event: KnowledgeCorrectionEvent, agentId: string): Promise<CorrectionProjectionClaim>
  complete(event: KnowledgeCorrectionEvent, agentId: string, memoryId: string): Promise<void>
  fail(event: KnowledgeCorrectionEvent, agentId: string, failureCode: string): Promise<void>
  ignore(event: KnowledgeCorrectionEvent, agentId: string, reason: string): Promise<void>
}

export type XiweiCorrectionSource = Readonly<{
  productId: string
  productCategory: string
  productAttributes: readonly string[]
  before: Readonly<{ id: string; origin: string; title: string; body: string }>
  after: Readonly<{ id: string; origin: string; title: string; body: string }>
  evidenceRefs: readonly string[]
}>

export interface XiweiCorrectionSourceLoader {
  load(event: KnowledgeCorrectionEvent): Promise<XiweiCorrectionSource | null>
}

export type XiweiCorrectionProjectionResult =
  | Readonly<{ status: 'COMPLETED'; memoryId: string }>
  | Readonly<{ status: 'IGNORED' | 'BUSY' }>

export class XiweiCorrectionProjector {
  constructor(private readonly dependencies: Readonly<{
    receipts: CorrectionProjectionReceipts
    corrections: XiweiCorrectionSourceLoader
    gateway: Pick<MemoryGateway, 'record_experience'>
  }>) {}

  async project(event: KnowledgeCorrectionEvent): Promise<XiweiCorrectionProjectionResult> {
    const agentId = CORE_AGENTS.xiwei.id
    const claim = await this.dependencies.receipts.claim(event, agentId)
    if (claim.status !== 'CLAIMED') return claim

    const source = await this.dependencies.corrections.load(event)
    if (!source || source.before.origin !== 'AI_EXTRACTED' || source.after.origin !== 'HUMAN_REVISED') {
      await this.dependencies.receipts.ignore(event, agentId, 'CORRECTION_TRANSITION_INELIGIBLE')
      return { status: 'IGNORED' }
    }
    if (source.evidenceRefs.length === 0) {
      await this.dependencies.receipts.ignore(event, agentId, 'CORRECTION_EVIDENCE_MISSING')
      return { status: 'IGNORED' }
    }

    try {
      const recorded = await this.dependencies.gateway.record_experience({
        tenantId: event.tenantId,
        agentId,
        actorKind: 'LONG_LIVED',
        actorId: event.actorId,
        requestId: event.eventId,
      }, {
        scope: 'AGENT',
        reason: 'HUMAN_CORRECTION',
        content: correctionMethod(),
        importance: 95,
        occurredAt: event.occurredAt.toISOString(),
        entity: { type: 'product-category', id: source.productCategory },
        outcome: 'SUCCESS',
        sourceEventId: event.eventId,
        evidenceRefs: [...new Set(source.evidenceRefs)],
        metadata: {
          productId: source.productId,
          productCategory: source.productCategory,
          productAttributes: [...source.productAttributes],
          beforeVersionId: source.before.id,
          afterVersionId: source.after.id,
          correctionKind: 'FIELD_EVIDENCE_RECONFIRMATION',
        },
      })
      await this.dependencies.receipts.complete(event, agentId, recorded.id)
      return { status: 'COMPLETED', memoryId: recorded.id }
    } catch (error) {
      await this.dependencies.receipts.fail(event, agentId, 'MEMORY_WRITE_FAILED')
      throw error
    }
  }
}

function correctionMethod(): string {
  return [
    'When a tolerance expression appears for this product class, identify the controlled field explicitly',
    'and confirm its value from the current product Evidence.',
    'Never use a default tolerance and never transfer a prior product numeric value.',
  ].join(' ')
}
