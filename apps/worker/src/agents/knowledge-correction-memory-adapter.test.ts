import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { KnowledgeCorrectionMemoryAdapter } from './knowledge-correction-memory-adapter.js'
import type { UnifiedSystemEvent } from './memory-profile.js'

describe('KnowledgeCorrectionMemoryAdapter', () => {
  it('translates a human correction into transferable guidance without copying the old value', async () => {
    const event = correctionEvent()
    const evidenceRef = `knowledge-evidence:${randomUUID()}`
    const adapter = new KnowledgeCorrectionMemoryAdapter({
      loadCorrection: vi.fn(async () => ({
        productId: randomUUID(), productCategory: 'precision-gear',
        productAttributes: ['controlled-dimension'],
        before: { id: randomUUID(), origin: 'AI_EXTRACTED', body: 'Default tolerance applies.' },
        after: { id: randomUUID(), origin: 'HUMAN_REVISED', body: 'Tolerance is ±0.02 mm.' },
        evidenceRefs: [evidenceRef],
      })),
    })

    const candidates = await adapter.loadCandidates(event)

    expect(candidates).toEqual([expect.objectContaining({
      candidateKey: expect.stringMatching(/^knowledge-correction:/u),
      admissionRuleId: 'human-knowledge-correction', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
      entity: { type: 'product-category', id: 'precision-gear' }, evidenceRefs: [evidenceRef],
    })])
    expect(candidates[0]!.transferableGuidance).toContain('current product Evidence')
    expect(candidates[0]!.transferableGuidance).not.toContain('±0.02')
  })

  it('returns no Candidate for an ineligible transition or missing Evidence', async () => {
    const event = correctionEvent()
    const loadCorrection = vi.fn()
    const adapter = new KnowledgeCorrectionMemoryAdapter({ loadCorrection })
    loadCorrection.mockResolvedValueOnce(null)
    await expect(adapter.loadCandidates(event)).resolves.toEqual([])
    loadCorrection.mockResolvedValueOnce({
      productId: randomUUID(), productCategory: 'precision-gear', productAttributes: [],
      before: { id: randomUUID(), origin: 'HUMAN_REVISED', body: 'before' },
      after: { id: randomUUID(), origin: 'HUMAN_REVISED', body: 'after' }, evidenceRefs: [],
    })
    await expect(adapter.loadCandidates(event)).resolves.toEqual([])
  })
})

function correctionEvent(): UnifiedSystemEvent {
  return {
    tenantId: randomUUID(), eventId: randomUUID(), actorId: randomUUID(),
    occurredAt: new Date(), name: 'knowledge.updated', aggregateType: 'knowledge_entry',
    aggregateId: randomUUID(), publicPayload: { origin: 'HUMAN_REVISED' },
  }
}
