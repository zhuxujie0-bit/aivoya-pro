import { describe, expect, it } from 'vitest'

import { assertExperienceAdmitted } from './admission-policy.js'
import type { ExperienceReason, MemoryAccessContext, RecordExperienceInput } from './contracts.js'

const context: MemoryAccessContext = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  agentId: 'sales-agent',
  actorKind: 'LONG_LIVED',
  actorId: '22222222-2222-4222-8222-222222222222',
  requestId: '33333333-3333-4333-8333-333333333333',
}

const baseInput: RecordExperienceInput = {
  scope: 'AGENT',
  reason: 'HUMAN_CORRECTION',
  content: 'The customer corrected the required tolerance to ±0.02 mm.',
  importance: 80,
  occurredAt: '2026-08-11T08:00:00.000Z',
}

describe('assertExperienceAdmitted', () => {
  it.each<ExperienceReason>([
    'HUMAN_CORRECTION',
    'REAL_OUTCOME',
    'IMPORTANT_SUCCESS',
    'IMPORTANT_FAILURE',
    'ANOMALY',
    'HIGH_VALUE_DECISION',
  ])('admits the durable reason %s for a long-lived agent', (reason) => {
    expect(() => assertExperienceAdmitted(context, { ...baseInput, reason })).not.toThrow()
  })

  it('denies permanent writes by a dynamic subagent', () => {
    expect(() => assertExperienceAdmitted({
      ...context,
      actorKind: 'SUBAGENT',
      parentAgentId: 'sales-agent',
      agentId: 'research-subagent-42',
    }, baseInput)).toThrowError(expect.objectContaining({ code: 'SUBAGENT_PERSISTENCE_FORBIDDEN' }))
  })

  it('denies tenant-agent writes to the read-only global scope', () => {
    expect(() => assertExperienceAdmitted(context, {
      ...baseInput,
      scope: 'GLOBAL',
    })).toThrowError(expect.objectContaining({ code: 'GLOBAL_SCOPE_READ_ONLY' }))
  })

  it('requires task and project identifiers for their scopes', () => {
    expect(() => assertExperienceAdmitted(context, {
      ...baseInput,
      scope: 'TASK',
    })).toThrowError(expect.objectContaining({ code: 'MEMORY_SCOPE_KEY_REQUIRED' }))
    expect(() => assertExperienceAdmitted(context, {
      ...baseInput,
      scope: 'PROJECT',
    })).toThrowError(expect.objectContaining({ code: 'MEMORY_SCOPE_KEY_REQUIRED' }))
  })

  it('rejects low-value or malformed experience content', () => {
    expect(() => assertExperienceAdmitted(context, {
      ...baseInput,
      content: 'ok',
    })).toThrowError(expect.objectContaining({ code: 'EXPERIENCE_INVALID' }))
    expect(() => assertExperienceAdmitted(context, {
      ...baseInput,
      importance: 0,
    })).toThrowError(expect.objectContaining({ code: 'EXPERIENCE_INVALID' }))
  })
})
