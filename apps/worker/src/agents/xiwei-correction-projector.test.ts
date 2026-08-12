import { randomUUID } from 'node:crypto'

import type { MemoryGateway } from '@aivoya/memory'
import { describe, expect, it, vi } from 'vitest'

import { XiweiCorrectionProjector } from './xiwei-correction-projector.js'

describe('XiweiCorrectionProjector', () => {
  it('records one transferable correction method with Event and Evidence provenance', async () => {
    const fixture = projectorFixture()

    await expect(fixture.projector.project(fixture.event)).resolves.toEqual({
      status: 'COMPLETED',
      memoryId: fixture.memoryId,
    })

    expect(fixture.gateway.record_experience).toHaveBeenCalledWith({
      tenantId: fixture.event.tenantId,
      agentId: 'xiwei',
      actorKind: 'LONG_LIVED',
      actorId: fixture.event.actorId,
      requestId: fixture.event.eventId,
    }, expect.objectContaining({
      scope: 'AGENT',
      reason: 'HUMAN_CORRECTION',
      sourceEventId: fixture.event.eventId,
      evidenceRefs: fixture.evidenceRefs,
      entity: { type: 'product-category', id: 'precision-gear' },
    }))
    const experience = fixture.gateway.record_experience.mock.calls[0]![1]
    expect(experience.content).toContain('identify the controlled field')
    expect(experience.content).toContain('current product Evidence')
    expect(experience.content).toContain('never transfer a prior product numeric value')
    expect(experience.content).not.toContain('±0.02 mm')
    expect(fixture.receipts.complete).toHaveBeenCalledWith(
      fixture.event, 'xiwei', fixture.memoryId,
    )
  })

  it('does not project a correction without current Evidence', async () => {
    const fixture = projectorFixture({ evidenceRefs: [] })

    await expect(fixture.projector.project(fixture.event)).resolves.toEqual({ status: 'IGNORED' })

    expect(fixture.gateway.record_experience).not.toHaveBeenCalled()
    expect(fixture.receipts.ignore).toHaveBeenCalledWith(fixture.event, 'xiwei', 'CORRECTION_EVIDENCE_MISSING')
  })

  it('does not project a transition that is not AI extracted to human revised', async () => {
    const fixture = projectorFixture({ beforeOrigin: 'HUMAN_REVISED' })

    await expect(fixture.projector.project(fixture.event)).resolves.toEqual({ status: 'IGNORED' })
    expect(fixture.gateway.record_experience).not.toHaveBeenCalled()
  })

  it('retries after Hindsight failure and completes duplicate delivery only once', async () => {
    const fixture = projectorFixture()
    fixture.gateway.record_experience
      .mockRejectedValueOnce(new Error('hindsight unavailable'))
      .mockResolvedValueOnce({ id: fixture.memoryId, state: 'ACTIVE', deduplicated: true })

    await expect(fixture.projector.project(fixture.event)).rejects.toThrow('hindsight unavailable')
    expect(fixture.receipts.fail).toHaveBeenCalledWith(fixture.event, 'xiwei', 'MEMORY_WRITE_FAILED')

    await expect(fixture.projector.project(fixture.event)).resolves.toEqual({
      status: 'COMPLETED', memoryId: fixture.memoryId,
    })
    fixture.receipts.claim.mockResolvedValueOnce({ status: 'COMPLETED', memoryId: fixture.memoryId })
    await expect(fixture.projector.project(fixture.event)).resolves.toEqual({
      status: 'COMPLETED', memoryId: fixture.memoryId,
    })
    expect(fixture.gateway.record_experience).toHaveBeenCalledTimes(2)
  })
})

function projectorFixture(overrides: {
  evidenceRefs?: string[]
  beforeOrigin?: string
} = {}) {
  const event = {
    tenantId: randomUUID(),
    eventId: randomUUID(),
    actorId: randomUUID(),
    occurredAt: new Date('2026-08-12T05:00:00.000Z'),
  }
  const memoryId = randomUUID()
  const evidenceRefs = overrides.evidenceRefs ?? [`knowledge-evidence:${randomUUID()}`]
  const source = {
    productId: randomUUID(),
    productCategory: 'precision-gear',
    productAttributes: ['fineblanked', 'controlled-dimension'],
    before: {
      id: randomUUID(),
      origin: overrides.beforeOrigin ?? 'AI_EXTRACTED',
      title: 'Tolerance',
      body: 'Default tolerance applies.',
    },
    after: {
      id: randomUUID(),
      origin: 'HUMAN_REVISED',
      title: 'Controlled tolerance',
      body: 'The controlled dimension tolerance is ±0.02 mm.',
    },
    evidenceRefs,
  }
  const receipts = {
    claim: vi.fn(async () => ({ status: 'CLAIMED' as const })),
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
    ignore: vi.fn(async () => undefined),
  }
  const gateway = {
    record_experience: vi.fn(async () => ({ id: memoryId, state: 'ACTIVE' as const, deduplicated: false })),
  } as unknown as Pick<MemoryGateway, 'record_experience'> & {
    record_experience: ReturnType<typeof vi.fn>
  }
  const projector = new XiweiCorrectionProjector({
    receipts,
    corrections: { load: vi.fn(async () => source) },
    gateway,
  })
  return { event, memoryId, evidenceRefs, receipts, gateway, projector }
}
