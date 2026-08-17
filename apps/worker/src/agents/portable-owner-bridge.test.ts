import { describe, expect, it, vi } from 'vitest'

import { PortableOwnerBridge, mapPortableTerminal } from './portable-owner-bridge.js'

const run = { id: '11111111-1111-4111-8111-111111111111',
  tenantId: '22222222-2222-4222-8222-222222222222', agentId: 'xiwei',
  actorId: '33333333-3333-4333-8333-333333333333', profileVersion: 'profile/1', tuningVersion: 'tuning/1' }
const ref = { kind: 'controlled-artifact' as const, id: '44444444-4444-4444-8444-444444444444',
  contentHash: 'a'.repeat(64), capturedAt: '2026-08-14T07:00:00.000Z' }

describe('PortableOwnerBridge', () => {
  it('maps the four Portable states without inventing a business outcome', () => {
    expect(mapPortableTerminal('completed')).toMatchObject({ status: 'SUCCEEDED', outcome: 'UNKNOWN' })
    expect(mapPortableTerminal('needs_review')).toMatchObject({ status: 'BLOCKED', outcome: 'UNKNOWN' })
    expect(mapPortableTerminal('stopped')).toMatchObject({ status: 'ABORTED', outcome: 'UNKNOWN' })
    expect(mapPortableTerminal('failed')).toMatchObject({ status: 'FAILED', outcome: 'UNKNOWN' })
    expect(mapPortableTerminal('completed', 'SUCCESS')).toMatchObject({ outcome: 'SUCCESS' })
    expect(() => mapPortableTerminal('needs_review', 'SUCCESS')).toThrow('PORTABLE_OWNER_OUTCOME_PROOF_INVALID')
  })

  it('passes only the controlled persisted Artifact ref into Owner Pipeline.complete', async () => {
    const pipeline = { complete: vi.fn(async () => ({ ok: true })), resume: vi.fn() }
    const bridge = new PortableOwnerBridge(pipeline as never)
    await bridge.complete(run, { status: 'completed', reference: ref, provenOutcome: 'SUCCESS' })
    expect(pipeline.complete).toHaveBeenCalledWith(run, {
      status: 'SUCCEEDED', outcome: 'SUCCESS', outputRefs: [ref], signals: {},
    })
  })
})
