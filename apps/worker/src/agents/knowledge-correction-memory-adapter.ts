import type {
  AgentMemoryEventAdapter,
  ExperienceCandidate,
  UnifiedSystemEvent,
} from './memory-profile.js'

export type KnowledgeCorrectionSource = Readonly<{
  productId: string
  productCategory: string
  productAttributes: readonly string[]
  before: Readonly<{ id: string; origin: string; body: string }>
  after: Readonly<{ id: string; origin: string; body: string }>
  evidenceRefs: readonly string[]
}>

export interface KnowledgeCorrectionSourceLoader {
  loadCorrection(event: UnifiedSystemEvent): Promise<KnowledgeCorrectionSource | null>
}

export class KnowledgeCorrectionMemoryAdapter implements AgentMemoryEventAdapter {
  readonly adapterId = 'knowledge-correction'
  readonly adapterVersion = '1.0.0'
  readonly selector = Object.freeze({ eventName: 'knowledge.updated', aggregateType: 'knowledge_entry' })

  constructor(private readonly source: KnowledgeCorrectionSourceLoader) {}

  async loadCandidates(event: UnifiedSystemEvent): Promise<readonly ExperienceCandidate[]> {
    const source = await this.source.loadCorrection(event)
    if (!source || source.before.origin !== 'AI_EXTRACTED'
      || source.after.origin !== 'HUMAN_REVISED' || source.evidenceRefs.length === 0) return []
    return [{
      candidateKey: `knowledge-correction:${source.after.id}`,
      admissionRuleId: 'human-knowledge-correction',
      scope: 'AGENT', reason: 'HUMAN_CORRECTION',
      transferableGuidance: [
        'When a tolerance expression appears for this product class, identify the controlled field explicitly',
        'and confirm its value from the current product Evidence.',
        'Never use a default tolerance and never transfer a prior product numeric value.',
      ].join(' '),
      importance: 95,
      entity: { type: 'product-category', id: source.productCategory },
      outcome: 'SUCCESS', evidenceRefs: [...new Set(source.evidenceRefs)].sort(),
      metadata: {
        productId: source.productId, productCategory: source.productCategory,
        productAttributes: [...source.productAttributes], beforeVersionId: source.before.id,
        afterVersionId: source.after.id, correctionKind: 'FIELD_EVIDENCE_RECONFIRMATION',
      },
    }]
  }
}
