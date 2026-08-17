import { describe, expect, it } from 'vitest'

import {
  shouhengClaimsInputSchema,
  shouhengClaimsResultSchema,
  toShouhengClaimsResultManifest,
} from '../shouheng-claims.js'

describe('Shouheng validate-claims contracts', () => {
  it('exports strict runtime contracts for the claims skill', () => {
    expect(shouhengClaimsInputSchema).toBeDefined()
    expect(shouhengClaimsResultSchema).toBeDefined()
  })

  it('keeps UTC-ms bytes strict and exposes snake-case output adapters', () => {
    const result = {
      status: 'stopped' as const,
      skillId: 'shouheng/validate-claims' as const,
      data: { reasonCode: 'stale_material_evidence', summary: 'Frozen evidence is stale.' },
      evidenceRefs: [],
      telemetry: { durationMs: 0, toolCalls: 0 as const, modelVersion: 'deterministic' as const, promptVersion: 'none' as const },
      nextHandoffs: [],
    }
    expect(toShouhengClaimsResultManifest(result).data).toEqual({
      reason_code: 'stale_material_evidence',
      summary: 'Frozen evidence is stale.',
    })
    const invalid = {
      context: { tenantId: '11111111-1111-4111-8111-111111111111', actorId: '22222222-2222-4222-8222-222222222222', agentId: 'shouheng', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'profile/1', productProfileFingerprint: 'a'.repeat(64), idempotencyKey: 'claims', asOf: '2026-08-13T20:00:00.000-04:00' },
      data: {}, evidenceRefs: [],
    }
    expect(shouhengClaimsInputSchema.safeParse(invalid).success).toBe(false)
  })
})
