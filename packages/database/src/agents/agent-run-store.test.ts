import { describe, expect, it } from 'vitest'

import {
  AgentRunStore,
  computeAgentArtifactFingerprint,
  computeAgentRunRequestHash,
  sanitizeAgentRunError,
} from './agent-run-store.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '66666666-6666-4666-8666-666666666666'
const BACKGROUND_JOB_ID = '77777777-7777-4777-8777-777777777777'
const AGENT_RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const NOW = '2026-08-12T08:00:00.000Z'
const IDEMPOTENCY_KEY = 'run idem 0001'

const CONTEXT = { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: REQUEST_ID } as const

function skillInput(tenantId = TENANT_ID, data: Record<string, unknown> = { query: 'industrial bearing' }) {
  return {
    context: {
      tenantId,
      actorId: ACTOR_ID,
      agentId: 'lieying',
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'b'.repeat(64),
      idempotencyKey: IDEMPOTENCY_KEY,
      asOf: NOW,
    },
    data,
    evidenceRefs: [],
  }
}

function runDraft() {
  return {
    agentRunId: AGENT_RUN_ID,
    agentId: 'lieying',
    contractVersion: 'agent-runtime/1',
    schemaVersion: 'agent-runtime-input/1',
    idempotencyKey: IDEMPOTENCY_KEY,
    backgroundJobId: BACKGROUND_JOB_ID,
    input: skillInput(),
  }
}

function skillRunStart() {
  return {
    agentRunId: AGENT_RUN_ID,
    skillRunId: SKILL_RUN_ID,
    skillId: 'lieying/discover-buyers',
    skillVersion: '1.0.0',
    attempt: 1,
    input: skillInput(),
    startedAt: NOW,
  }
}

function skillResult(status: 'completed' | 'needs_review' | 'stopped' | 'failed' = 'completed') {
  return {
    status,
    skillId: 'lieying/discover-buyers',
    data: { candidateCount: 1 },
    evidenceRefs: [{
      id: 'evidence-1',
      tenantId: TENANT_ID,
      referenceKind: 'canonical_external',
      sourceType: 'trade',
      sourceId: 'importyeti:buyer-1',
      claim: 'Acme Importers imported industrial bearings in Q2.',
      capturedAt: NOW,
      confidence: 0.9,
    }],
    telemetry: { durationMs: 12, toolCalls: 1, modelVersion: 'gpt-5-2026-08-01', promptVersion: 'discover-buyers/v3' },
    nextHandoffs: ['zhiyin/score-buyer-opportunity'],
  }
}

function poisonTx(): never {
  return new Proxy({}, {
    get: () => {
      throw new Error('persistence must not be touched by invalid input')
    },
  }) as never
}

describe('computeAgentArtifactFingerprint', () => {
  it('produces a 64-char lowercase sha256 hex digest', () => {
    expect(computeAgentArtifactFingerprint({ overall: 88 })).toMatch(/^[0-9a-f]{64}$/)
  })

  it('is stable under object key reordering, including nested objects', () => {
    expect(computeAgentArtifactFingerprint({ b: 2, a: 1 })).toBe(computeAgentArtifactFingerprint({ a: 1, b: 2 }))
    expect(computeAgentArtifactFingerprint({ outer: { b: 2, a: 1 }, list: [{ d: 4, c: 3 }] }))
      .toBe(computeAgentArtifactFingerprint({ list: [{ c: 3, d: 4 }], outer: { a: 1, b: 2 } }))
  })

  it('preserves array order semantics', () => {
    expect(computeAgentArtifactFingerprint({ steps: [1, 2] }))
      .not.toBe(computeAgentArtifactFingerprint({ steps: [2, 1] }))
  })
})

describe('computeAgentRunRequestHash', () => {
  const identity = {
    actorId: ACTOR_ID,
    requestId: REQUEST_ID,
    correlationId: '88888888-8888-4888-8888-888888888888',
    contractVersion: 'agent-runtime/1',
  }

  it('binds actor, agent/contract, profile version and fingerprint, asOf, data, and evidence', () => {
    const base = computeAgentRunRequestHash(identity, skillInput())
    expect(base).toMatch(/^[0-9a-f]{64}$/)

    expect(computeAgentRunRequestHash({ ...identity, actorId: OTHER_TENANT_ID }, skillInput())).not.toBe(base)
    expect(computeAgentRunRequestHash({ ...identity, contractVersion: 'agent-runtime/2' }, skillInput())).not.toBe(base)

    const byAgent = skillInput()
    byAgent.context.agentId = 'guanlan'
    expect(computeAgentRunRequestHash(identity, byAgent)).not.toBe(base)
    const byProfileVersion = skillInput()
    byProfileVersion.context.productProfileVersion = 'profile/2'
    expect(computeAgentRunRequestHash(identity, byProfileVersion)).not.toBe(base)
    const byProfileFingerprint = skillInput()
    byProfileFingerprint.context.productProfileFingerprint = 'c'.repeat(64)
    expect(computeAgentRunRequestHash(identity, byProfileFingerprint)).not.toBe(base)
    const byAsOf = skillInput()
    byAsOf.context.asOf = '2026-08-11T08:00:00.000Z'
    expect(computeAgentRunRequestHash(identity, byAsOf)).not.toBe(base)
    expect(computeAgentRunRequestHash(identity, skillInput(TENANT_ID, { query: 'pneumatic valve' }))).not.toBe(base)
    const byEvidence = {
      ...skillInput(),
      evidenceRefs: [{
        id: 'evidence-1',
        tenantId: TENANT_ID,
        referenceKind: 'canonical_external',
        sourceType: 'trade',
        sourceId: 'importyeti:buyer-1',
        claim: 'Acme Importers imported industrial bearings in Q2.',
        capturedAt: NOW,
        confidence: 0.9,
      }],
    }
    expect(computeAgentRunRequestHash(identity, byEvidence)).not.toBe(base)
  })

  it('ignores each retry-mutable field independently', () => {
    const base = computeAgentRunRequestHash(identity, skillInput())

    expect(computeAgentRunRequestHash({
      ...identity,
      requestId: '99999999-9999-4999-8999-999999999999',
    }, skillInput())).toBe(base)

    expect(computeAgentRunRequestHash({
      ...identity,
      correlationId: undefined,
    }, skillInput())).toBe(base)

    const otherRunId = skillInput()
    otherRunId.context.agentRunId = '99999999-9999-4999-8999-999999999999'
    expect(computeAgentRunRequestHash(identity, otherRunId)).toBe(base)

    const otherSkillRunId = skillInput()
    otherSkillRunId.context.skillRunId = '88888888-8888-4888-8888-888888888888'
    expect(computeAgentRunRequestHash(identity, otherSkillRunId)).toBe(base)

    const otherKey = skillInput()
    otherKey.context.idempotencyKey = 'a different plaintext key'
    expect(computeAgentRunRequestHash(identity, otherKey)).toBe(base)
  })

  it('normalizes equivalent offset and UTC instants before hashing', () => {
    const zulu = skillInput()
    const offset = skillInput()
    offset.context.asOf = '2026-08-12T16:00:00+08:00'
    expect(computeAgentRunRequestHash(identity, offset)).toBe(computeAgentRunRequestHash(identity, zulu))
  })
})

describe('sanitizeAgentRunError', () => {
  it('redacts provider URL query strings and their secret values', () => {
    const error = sanitizeAgentRunError(new Error(
      'GET https://api.provider.example/maps/search?api_key=SECRET123&query=plumber returned 500',
    ))
    expect(error.message).not.toContain('SECRET123')
    expect(error.message).not.toContain('query=plumber')
    expect(error.message).not.toContain('?api_key')
  })

  it('redacts the Authorization credential value', () => {
    const error = sanitizeAgentRunError(new Error(
      'request failed with Authorization: Bearer tok_abc123 for account',
    ))
    expect(error.message).not.toContain('tok_abc123')
  })

  it.each([
    ['access_token', { access_token: 'tok_nested' }],
    ['private_key', { private_key: '-----BEGIN KEY-----' }],
    ['cookie', { cookie: 'session=abc' }],
    ['password', { password: 'hunter2' }],
    ['secret', { secret: 'shhh' }],
    ['apiKey', { apiKey: 'key-1' }],
  ])('redacts credential-like values from nested provider payloads: %s', (_key, payload) => {
    const leaked = Object.values(payload)[0] as string
    const error = sanitizeAgentRunError({
      code: 'PROVIDER_ERROR',
      message: 'provider call failed',
      providerPayload: payload,
    })
    const serialized = JSON.stringify(error)
    expect(serialized).not.toContain(leaked)
    expect(serialized).not.toContain('providerPayload')
  })

  it('never leaks prompt content', () => {
    const error = sanitizeAgentRunError({
      message: 'generation failed',
      prompt: 'You are a sales assistant. Confidential instructions.',
      systemPrompt: 'hidden system prompt',
    })
    const serialized = JSON.stringify(error)
    expect(serialized).not.toContain('Confidential instructions')
    expect(serialized).not.toContain('hidden system prompt')
  })

  it('preserves a safe code, retryable flag, and retry-after hint', () => {
    const error = sanitizeAgentRunError({
      code: 'PROVIDER_RATE_LIMIT',
      message: 'slow down',
      retryable: true,
      retryAfterSeconds: 30,
    })
    expect(error).toMatchObject({ code: 'PROVIDER_RATE_LIMIT', retryable: true, retryAfterSeconds: 30 })
    expect(typeof error.message).toBe('string')
    expect(error.message.length).toBeGreaterThan(0)
  })

  it.each([
    'X'.repeat(500),
    'bad code with spaces\n',
    '',
  ])('degrades an illegal or overlong error code to the safe uniform code: %j', (code) => {
    expect(sanitizeAgentRunError({ code, message: 'failed', retryable: false }).code).toBe('AGENT_RUN_INTERNAL')
  })

  it.each([undefined, null, 42, 'plain string'])('never throws on junk input: %j', (junk) => {
    const error = sanitizeAgentRunError(junk)
    expect(error).toMatchObject({ retryable: false })
    expect(error.code.length).toBeGreaterThan(0)
    expect(error.message.length).toBeGreaterThan(0)
  })

  it('never throws on circular structures', () => {
    const circular: Record<string, unknown> = { message: 'boom' }
    circular.self = circular
    expect(() => sanitizeAgentRunError(circular)).not.toThrow()
  })

  it('does not mangle ordinary prose containing security-related words', () => {
    const error = sanitizeAgentRunError(new Error('search for security token manufacturers returned no rows'))
    expect(error.message).toContain('security token manufacturers')
  })
})

describe('AgentRunStore input boundary', () => {
  const store = new AgentRunStore()

  it('rejects an unknown agent before touching persistence', async () => {
    await expect(store.createRun(poisonTx(), CONTEXT, { ...runDraft(), agentId: 'nova' as never }))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a cross-tenant run context before touching persistence', async () => {
    await expect(store.createRun(
      poisonTx(),
      { ...CONTEXT, tenantId: OTHER_TENANT_ID },
      runDraft(),
    )).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
  })

  it('rejects a non-printable idempotency key before touching persistence', async () => {
    await expect(store.createRun(poisonTx(), CONTEXT, { ...runDraft(), idempotencyKey: 'line\nbreak' }))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a missing caller-supplied evaluation time', async () => {
    const draft = runDraft()
    const contextWithoutAsOf = { ...draft.input.context, asOf: undefined }
    await expect(store.createRun(poisonTx(), CONTEXT, {
      ...draft,
      input: { ...draft.input, context: contextWithoutAsOf },
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it.each([
    { nested: { apiKey: 'secret' } },
    { headers: { Authorization: 'Bearer secret' } },
    { prompt: 'You are a sales assistant.' },
    { providerPayload: { rows: [] } },
    { sourceUrl: 'https://catalog.example.com/items?api_key=SECRET123' },
  ])('rejects credential, prompt, or provider payload channels in data: %j', async (data) => {
    await expect(store.createRun(poisonTx(), CONTEXT, { ...runDraft(), input: skillInput(TENANT_ID, data) }))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects credential channels in result data before touching persistence', async () => {
    await expect(store.finishSkillRun(poisonTx(), CONTEXT, {
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      result: { ...skillResult(), data: { nested: { apiKey: 'secret' } } },
      completedAt: NOW,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a well-formed but unknown skill id before touching persistence', async () => {
    await expect(store.startSkillRun(poisonTx(), CONTEXT, { ...skillRunStart(), skillId: 'lieying/teleport' as never }))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a real skill belonging to another agent at the run boundary', async () => {
    await expect(store.startSkillRun(poisonTx(), CONTEXT, {
      ...skillRunStart(),
      skillId: 'zhiyin/score-buyer-opportunity' as never,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a non-positive attempt before touching persistence', async () => {
    await expect(store.startSkillRun(poisonTx(), CONTEXT, { ...skillRunStart(), attempt: 0 }))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects skill evidence from another tenant before touching persistence', async () => {
    await expect(store.startSkillRun(poisonTx(), CONTEXT, {
      ...skillRunStart(),
      input: skillInput(OTHER_TENANT_ID),
    })).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
  })

  it('rejects a skill input actor that disagrees with the trusted context before touching persistence', async () => {
    const input = skillInput()
    await expect(store.startSkillRun(poisonTx(), CONTEXT, {
      ...skillRunStart(),
      input: {
        ...input,
        context: { ...input.context, actorId: '88888888-8888-4888-8888-888888888888' },
      },
    })).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
  })

  it.each([
    ['agentRunId', '88888888-8888-4888-8888-888888888888'],
    ['skillRunId', '77777777-7777-4777-8777-777777777777'],
  ] as const)('rejects an internally inconsistent skill input %s before touching persistence', async (field, value) => {
    const input = skillInput()
    await expect(store.startSkillRun(poisonTx(), CONTEXT, {
      ...skillRunStart(),
      input: { ...input, context: { ...input.context, [field]: value } },
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a failed finish without an error', async () => {
    await expect(store.finishSkillRun(poisonTx(), CONTEXT, {
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      result: { ...skillResult('failed'), evidenceRefs: [] },
      completedAt: NOW,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects a completed finish without evidence', async () => {
    await expect(store.finishSkillRun(poisonTx(), CONTEXT, {
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      result: { ...skillResult(), evidenceRefs: [] },
      completedAt: NOW,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('rejects result evidence from another tenant against the trusted run tenant', async () => {
    const crossTenant = { ...skillResult().evidenceRefs[0]!, tenantId: OTHER_TENANT_ID }
    await expect(store.finishSkillRun(poisonTx(), CONTEXT, {
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      result: { ...skillResult(), evidenceRefs: [crossTenant] },
      completedAt: NOW,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
  })

  it('rejects finishing a run with the infrastructure queued status', async () => {
    await expect(store.finishRun(poisonTx(), CONTEXT, {
      agentRunId: AGENT_RUN_ID,
      status: 'queued' as never,
      completedAt: NOW,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })
})
