import { describe, expect, it } from 'vitest'

import {
  AGENT_IDS,
  AGENT_SKILL_IDS,
  agentEvidenceRefSchema,
  agentIdSchema,
  agentRunContextSchema,
  agentSkillIdSchema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  agentToolErrorSchema,
  computeAgentCanonicalFingerprint,
  computeAgentInputFingerprint,
  fromAgentSkillResultManifest,
  sanitizeAgentErrorMessage,
  skillResultStatusSchema,
  toSafeAgentInputSnapshot,
  toAgentSkillResultManifest,
  toQualificationV2EvidenceRef,
} from '../index.js'
import { qualificationV2EvidenceSchema } from '../qualification-v2.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const AGENT_RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const PARENT_SKILL_RUN_ID = '55555555-5555-4555-8555-555555555555'
const NOW = '2026-08-12T08:00:00.000Z'
const FINGERPRINT = 'a'.repeat(64)

const VALID_CONTEXT = {
  tenantId: TENANT_ID,
  actorId: ACTOR_ID,
  agentId: 'lieying',
  agentRunId: AGENT_RUN_ID,
  skillRunId: SKILL_RUN_ID,
  productProfileVersion: 'profile/1',
  productProfileFingerprint: FINGERPRINT,
  idempotencyKey: 'short',
  asOf: NOW,
} as const

const VALID_EVIDENCE_REF = {
  id: 'evidence-1',
  tenantId: TENANT_ID,
  referenceKind: 'canonical_external',
  sourceType: 'trade',
  sourceId: 'importyeti:buyer-1',
  claim: 'Acme Importers imported industrial bearings in Q2.',
  capturedAt: NOW,
  confidence: 0.9,
} as const

const VALID_TELEMETRY = {
  durationMs: 12,
  toolCalls: 1,
  modelVersion: 'gpt-5-2026-08-01',
  promptVersion: 'discover-buyers/v3',
} as const

const VALID_INPUT = {
  context: VALID_CONTEXT,
  data: { query: 'industrial bearing', region: 'US' },
  evidenceRefs: [VALID_EVIDENCE_REF],
} as const

function completedResult() {
  return {
    status: 'completed',
    skillId: 'lieying/discover-buyers',
    data: { candidateCount: 1 },
    evidenceRefs: [VALID_EVIDENCE_REF],
    telemetry: VALID_TELEMETRY,
    nextHandoffs: ['zhiyin/score-buyer-opportunity'],
  }
}

function evidenceRefs(count: number) {
  return Array.from({ length: count }, (_, i) => ({ ...VALID_EVIDENCE_REF, id: `evidence-${i}` }))
}

describe('agent canonical fingerprints', () => {
  it('produces the same content fingerprint for equivalent object key ordering', () => {
    expect(computeAgentCanonicalFingerprint({
      b: 2,
      a: 1,
      nested: { z: 3, y: 4 },
      rows: [{ b: 2, a: 1 }],
    })).toBe('0bcacfcfe675458d74de1fb61d5a7bbd98425efc6794b518fe6b6466ae8aedfa')
    expect(computeAgentCanonicalFingerprint({
      rows: [{ a: 1, b: 2 }],
      nested: { y: 4, z: 3 },
      a: 1,
      b: 2,
    })).toBe('0bcacfcfe675458d74de1fb61d5a7bbd98425efc6794b518fe6b6466ae8aedfa')
  })

  it('normalizes replay-mutable input identity before hashing', () => {
    const safe = toSafeAgentInputSnapshot({
      ...VALID_INPUT,
      context: {
        ...VALID_INPUT.context,
        asOf: '2026-08-12T16:00:00.000+08:00',
      },
    })

    expect(safe.context).toEqual({
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      agentId: 'lieying',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: FINGERPRINT,
      asOf: NOW,
    })
    expect(computeAgentInputFingerprint(safe)).toBe(computeAgentInputFingerprint(
      toSafeAgentInputSnapshot(VALID_INPUT),
    ))
    expect(computeAgentInputFingerprint({ ...safe, data: { query: 'changed', region: 'US' } }))
      .not.toBe(computeAgentInputFingerprint(safe))
  })
})

describe('agent runtime contract API surface', () => {
  it('exports frozen agent and skill id constants', () => {
    expect(Object.isFrozen(AGENT_IDS)).toBe(true)
    expect(Object.isFrozen(AGENT_SKILL_IDS)).toBe(true)
    expect(AGENT_IDS).toHaveLength(8)
    expect(AGENT_SKILL_IDS).toHaveLength(26)
  })

  it.each([
    ['agentIdSchema', agentIdSchema],
    ['agentSkillIdSchema', agentSkillIdSchema],
    ['skillResultStatusSchema', skillResultStatusSchema],
    ['agentRunContextSchema', agentRunContextSchema],
    ['agentEvidenceRefSchema', agentEvidenceRefSchema],
    ['agentSkillInputSchema', agentSkillInputSchema],
    ['agentSkillResultSchema', agentSkillResultSchema],
    ['agentToolErrorSchema', agentToolErrorSchema],
    ['sanitizeAgentErrorMessage', sanitizeAgentErrorMessage],
    ['toQualificationV2EvidenceRef', toQualificationV2EvidenceRef],
  ])('exports %s', (_name, api) => {
    expect(api).toBeDefined()
  })
})

describe('agent id contract', () => {
  it('freezes exactly the eight agent ids', () => {
    expect([...AGENT_IDS].sort()).toEqual([
      'feishu', 'fupan', 'guanlan', 'lieying', 'shouheng', 'xiwei', 'zhibi', 'zhiyin',
    ])
    for (const id of AGENT_IDS) {
      expect(agentIdSchema.parse(id)).toBe(id)
    }
  })

  it.each(['nova', 'XIWEI', 'lieying2', '', 'lie ying'])('rejects unknown agent id: %j', (id) => {
    expect(() => agentIdSchema.parse(id)).toThrow()
  })

  it('rejects a run context bound to an unknown agent', () => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, agentId: 'nova' })).toThrow()
  })
})

describe('agent skill id contract', () => {
  it('freezes exactly the 26 declared agent/skill ids', () => {
    expect([...AGENT_SKILL_IDS].sort()).toEqual([
      'feishu/execute-channel-send',
      'feishu/monitor-channel-risk',
      'feishu/schedule-approved-outreach',
      'fupan/attribute-outcomes',
      'fupan/classify-outcome',
      'fupan/propose-recalibration',
      'guanlan/design-buyer-search',
      'guanlan/monitor-market-signals',
      'guanlan/research-target-market',
      'lieying/discover-buyers',
      'lieying/enrich-buyer-contacts',
      'lieying/verify-company-identity',
      'shouheng/open-review-gate',
      'shouheng/preflight-action',
      'shouheng/validate-claims',
      'xiwei/build-product-profile',
      'xiwei/extract-product-evidence',
      'xiwei/prepare-product-evidence',
      'xiwei/refresh-product-profile',
      'zhibi/draft-inbox-reply',
      'zhibi/draft-outreach-message',
      'zhibi/manufacturing-export-sales-messaging',
      'zhibi/revise-content',
      'zhiyin/form-value-hypothesis',
      'zhiyin/qualify-buyer',
      'zhiyin/score-buyer-opportunity',
    ])
    for (const id of AGENT_SKILL_IDS) {
      expect(agentSkillIdSchema.parse(id)).toBe(id)
    }
  })

  it('rejects a well-formed but unknown skill id', () => {
    expect(() => agentSkillIdSchema.parse('lieying/teleport')).toThrow()
  })

  it('rejects an id combination that is not one of the 26 declared agent/skill pairs', () => {
    expect(() => agentSkillIdSchema.parse('zhiyin/discover-buyers')).toThrow()
  })
})

describe('skill result status contract', () => {
  it.each(['completed', 'needs_review', 'stopped', 'failed'])('accepts status: %j', (status) => {
    expect(skillResultStatusSchema.parse(status)).toBe(status)
  })

  it.each(['success', 'running', 'queued', 'COMPLETED', ''])('rejects status: %j', (status) => {
    expect(() => skillResultStatusSchema.parse(status)).toThrow()
  })
})

describe('agent run context contract', () => {
  it('accepts a complete valid context with an optional parent skill run', () => {
    expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, parentSkillRunId: PARENT_SKILL_RUN_ID }))
      .toEqual({ ...VALID_CONTEXT, parentSkillRunId: PARENT_SKILL_RUN_ID })
  })

  it('requires the caller-supplied evaluation time', () => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, asOf: undefined })).toThrow()
  })

  it('rejects additional context keys', () => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, debug: true })).toThrow()
  })

  it.each([
    ['tenantId', 'not-a-uuid'],
    ['actorId', ''],
    ['agentRunId', '123'],
    ['skillRunId', 'not-a-uuid'],
    ['parentSkillRunId', 'x'],
  ])('rejects invalid identifier %s: %j', (key, value) => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, [key]: value })).toThrow()
  })

  it.each(['profile/1', 'product-profile/1.0.0', 'product-v3:knowledge-abcd'])(
    'accepts opaque product profile version: %j',
    (version) => {
      expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, productProfileVersion: version })
        .productProfileVersion).toBe(version)
    },
  )

  it('trims surrounding whitespace from the product profile version', () => {
    expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, productProfileVersion: '  profile/1  ' })
      .productProfileVersion).toBe('profile/1')
  })

  it('accepts product profile versions at the exact 1 and 128 character boundaries', () => {
    expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, productProfileVersion: 'v' }).productProfileVersion).toBe('v')
    expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, productProfileVersion: 'x'.repeat(128) })
      .productProfileVersion).toHaveLength(128)
  })

  it.each(['', '   ', 'x'.repeat(129)])('rejects blank or overlong product profile version: %j', (version) => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, productProfileVersion: version })).toThrow()
  })

  it.each([
    'z'.repeat(64),
    'A'.repeat(64),
    'a'.repeat(63),
    'a'.repeat(65),
    'not-a-fingerprint',
  ])('rejects invalid product profile fingerprint: %j', (fingerprint) => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, productProfileFingerprint: fingerprint })).toThrow()
  })

  it.each(['short', 'k', 'a'.repeat(128), 'run idem 0001'])(
    'accepts printable ASCII idempotency keys of 1-128 chars: %j',
    (idempotencyKey) => {
      expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, idempotencyKey }).idempotencyKey).toBe(idempotencyKey)
    },
  )

  it.each(['', 'a'.repeat(129), 'line\nbreak', '	tab', '中文键'])(
    'rejects empty, overlong, or non-printable idempotency keys: %j',
    (idempotencyKey) => {
      expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, idempotencyKey })).toThrow()
    },
  )

  it.each([
    '2026-08-12T08:00:00Z',
    '2026-08-12T08:00:00.1Z',
    '2026-08-12T08:00:00.12Z',
    '2026-08-12T08:00:00.123Z',
    '2026-08-12T16:00:00+08:00',
    '2026-08-12T08:00:00.123+08:00',
  ])('accepts RFC 3339 caller time with 0-3 fractional digits: %j', (asOf) => {
    expect(agentRunContextSchema.parse({ ...VALID_CONTEXT, asOf }).asOf).toBe(asOf)
  })

  it.each([
    'not-a-timestamp',
    '2026-08-12',
    '2026-08-12 08:00:00',
    '2026-08-12T08:00:00.1234Z',
    '2026-08-12T08:00:00.000000001Z',
  ])('rejects invalid or sub-millisecond caller time: %j', (asOf) => {
    expect(() => agentRunContextSchema.parse({ ...VALID_CONTEXT, asOf })).toThrow()
  })
})

describe('agent evidence ref contract', () => {
  it('accepts a valid evidence ref with explicit provenance', () => {
    expect(agentEvidenceRefSchema.parse(VALID_EVIDENCE_REF)).toEqual(VALID_EVIDENCE_REF)
  })

  it.each([
    'knowledge_evidence',
    'canonical_external',
    'legacy_scoped',
    'interaction_event',
    'human_review',
  ])('accepts runtime reference kind: %j', (referenceKind) => {
    expect(agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, referenceKind }))
      .toMatchObject({ referenceKind })
  })

  it.each(['canonical', 'provider', 'raw', 'CANONICAL_EXTERNAL'])(
    'rejects compressed or unknown reference kinds: %j',
    (referenceKind) => {
      expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, referenceKind })).toThrow()
    },
  )

  it('requires tenantId and referenceKind', () => {
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, tenantId: undefined })).toThrow()
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, referenceKind: undefined })).toThrow()
  })

  it('accepts an optional critical flag and rejects a non-boolean one', () => {
    const ref = { ...VALID_EVIDENCE_REF, critical: true }
    expect(agentEvidenceRefSchema.parse(ref)).toEqual(ref)
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, critical: 'yes' })).toThrow()
  })

  it.each([
    'trade', 'public_business', 'public_web', 'contact_provider',
    'email_verifier', 'tenant_document', 'human', 'interaction_event',
  ])('accepts normalized source type: %j', (sourceType) => {
    expect(agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, sourceType })).toMatchObject({ sourceType })
  })

  it.each(['provider_dump', 'TRADE', ''])('rejects unknown source type: %j', (sourceType) => {
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, sourceType })).toThrow()
  })

  it.each([0, 1, 0.5])('accepts in-range confidence: %j', (confidence) => {
    expect(agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, confidence })).toMatchObject({ confidence })
  })

  it.each([1.5, -0.1, Number.NaN, Number.POSITIVE_INFINITY, '0.9'])(
    'rejects out-of-range or non-finite confidence: %j',
    (confidence) => {
      expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, confidence })).toThrow()
    },
  )

  it.each(['capturedAt', 'observedAt', 'expiresAt'])('rejects invalid timestamp field: %s', (key) => {
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, [key]: 'yesterday' })).toThrow()
  })

  it('rejects raw provider payloads and credentials attached to an evidence ref', () => {
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, payload: { importer: 'Acme' } })).toThrow()
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, authorization: 'Bearer abc' })).toThrow()
  })

  it('accepts text fields at their exact limits', () => {
    expect(agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, claim: 'x'.repeat(10_000) })).toBeDefined()
    expect(agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, id: 'x'.repeat(256) })).toBeDefined()
    expect(agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, sourceId: 'x'.repeat(256) })).toBeDefined()
  })

  it('rejects text fields one character beyond their limits', () => {
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, claim: 'x'.repeat(10_001) })).toThrow()
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, id: 'x'.repeat(257) })).toThrow()
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, sourceId: 'x'.repeat(257) })).toThrow()
    expect(() => agentEvidenceRefSchema.parse({ ...VALID_EVIDENCE_REF, claim: '' })).toThrow()
  })
})

describe('qualification v2 evidence mapping adapter', () => {
  it.each(['knowledge_evidence', 'canonical_external', 'interaction_event', 'human_review'])(
    'maps canonical-family reference kind %s to the v2 canonical kind explicitly',
    (referenceKind) => {
      const mapped = toQualificationV2EvidenceRef({ ...VALID_EVIDENCE_REF, referenceKind })
      expect(mapped.referenceKind).toBe('canonical')
      expect(qualificationV2EvidenceSchema.parse(mapped)).toMatchObject({ referenceKind: 'canonical' })
    },
  )

  it('keeps legacy_scoped unchanged through the mapping', () => {
    const mapped = toQualificationV2EvidenceRef({ ...VALID_EVIDENCE_REF, referenceKind: 'legacy_scoped' })
    expect(mapped.referenceKind).toBe('legacy_scoped')
    expect(qualificationV2EvidenceSchema.parse(mapped)).toMatchObject({ referenceKind: 'legacy_scoped' })
  })

  it('does not mutate the original runtime evidence ref', () => {
    const ref = { ...VALID_EVIDENCE_REF, referenceKind: 'human_review' }
    toQualificationV2EvidenceRef(ref)
    expect(ref.referenceKind).toBe('human_review')
  })
})

describe('agent skill input envelope contract', () => {
  it('accepts a valid context + data + evidenceRefs envelope', () => {
    expect(agentSkillInputSchema.parse(VALID_INPUT)).toEqual(VALID_INPUT)
  })

  it('accepts an empty evidence ref list and an empty data object', () => {
    expect(agentSkillInputSchema.parse({ ...VALID_INPUT, data: {}, evidenceRefs: [] })).toMatchObject({ data: {} })
  })

  it.each(['data', 'evidenceRefs', 'context'])('rejects a missing root key: %s', (key) => {
    const input = { ...VALID_INPUT, [key]: undefined }
    expect(() => agentSkillInputSchema.parse(input)).toThrow()
  })

  it('rejects additional root keys', () => {
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, options: { fast: true } })).toThrow()
  })

  it.each([[1, 2], 'query', null])('rejects non-object data: %j', (data) => {
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data })).toThrow()
  })

  it('rejects non-JSON-safe values inside data', () => {
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data: { fn: () => 1 } })).toThrow()
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data: { n: BigInt(1) } })).toThrow()
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data: { n: Number.NaN } })).toThrow()
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data: { n: Number.POSITIVE_INFINITY } })).toThrow()
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data: { gone: undefined } })).toThrow()
  })

  it('rejects circular data structures', () => {
    const circular: Record<string, unknown> = { a: 1 }
    circular.self = circular
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data: circular })).toThrow()
  })

  it.each([
    { nested: { apiKey: 'secret' } },
    { access_token: 'secret' },
    { x_api_key: 'secret' },
    { nested: { 'my-secret-token': 'secret' } },
    { headers: { Authorization: 'Bearer secret' } },
    { cookie: 'session=value' },
    { private_key: 'secret' },
  ])('rejects credential-bearing data: %j', (data) => {
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data })).toThrow()
  })

  it.each([
    { prompt: 'You are a sales assistant.' },
    { systemPrompt: 'hidden instructions' },
    { providerPayload: { rows: [] } },
  ])('rejects prompt or provider payload channels inside data: %j', (data) => {
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, data })).toThrow()
  })

  it('rejects credentials hidden inside nested arrays and deep structures', () => {
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      data: { batches: [{ headers: { Authorization: 'Bearer secret' } }] },
    })).toThrow()
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      data: { level1: { level2: { level3: [{ apiKey: 'secret' }] } } },
    })).toThrow()
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      data: { steps: [{ prompt: 'You are a sales assistant.' }] },
    })).toThrow()
  })

  it('rejects url query strings carrying secrets anywhere inside data', () => {
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      data: { sourceUrl: 'https://catalog.example.com/items?api_key=SECRET123' },
    })).toThrow()
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      data: { nested: { urls: ['https://catalog.example.com/items?access_token=tok_1'] } },
    })).toThrow()
  })

  it('does not reject ordinary values merely containing security-related words', () => {
    const input = {
      ...VALID_INPUT,
      data: { query: 'security token manufacturers', category: 'cookie packaging' },
    }
    expect(agentSkillInputSchema.parse(input)).toEqual(input)
  })

  it('accepts a canonical input snapshot at exactly the 1 MiB foundation limit', () => {
    const base = { ...VALID_INPUT, data: { blob: '' } }
    const input = { ...VALID_INPUT, data: { blob: 'x'.repeat(1_048_576 - JSON.stringify(base).length) } }
    expect(JSON.stringify(input).length).toBe(1_048_576)
    expect(agentSkillInputSchema.parse(input)).toBeDefined()
  })

  it('rejects a canonical input snapshot one byte beyond the 1 MiB foundation limit', () => {
    const base = { ...VALID_INPUT, data: { blob: '' } }
    const input = { ...VALID_INPUT, data: { blob: 'x'.repeat(1_048_577 - JSON.stringify(base).length) } }
    expect(() => agentSkillInputSchema.parse(input)).toThrow()
  })

  it('measures the 1 MiB foundation limit in UTF-8 bytes, not UTF-16 code units', () => {
    const base = { ...VALID_INPUT, data: { blob: '' } }
    const asciiBudget = 1_048_576 - JSON.stringify(base).length
    const codeUnitFit = { ...VALID_INPUT, data: { blob: '中'.repeat(asciiBudget) } }
    expect(JSON.stringify(codeUnitFit).length).toBeLessThanOrEqual(1_048_576)
    expect(() => agentSkillInputSchema.parse(codeUnitFit)).toThrow()

    const byteExact = { ...VALID_INPUT, data: { blob: '中'.repeat(Math.floor(asciiBudget / 3)) } }
    expect(agentSkillInputSchema.parse(byteExact)).toBeDefined()
  })

  it('rejects duplicate evidence ids inside one result envelope', () => {
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      evidenceRefs: [VALID_EVIDENCE_REF, { ...VALID_EVIDENCE_REF, claim: 'Another claim.' }],
    })).toThrow()
  })

  it('accepts exactly 100 evidence refs and rejects 101', () => {
    expect(agentSkillInputSchema.parse({ ...VALID_INPUT, evidenceRefs: evidenceRefs(100) })).toBeDefined()
    expect(() => agentSkillInputSchema.parse({ ...VALID_INPUT, evidenceRefs: evidenceRefs(101) })).toThrow()
  })

  it('rejects duplicate evidence ids inside one envelope', () => {
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      evidenceRefs: [VALID_EVIDENCE_REF, { ...VALID_EVIDENCE_REF, claim: 'Another claim.' }],
    })).toThrow()
  })

  it('rejects evidence from another tenant', () => {
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      evidenceRefs: [{ ...VALID_EVIDENCE_REF, tenantId: OTHER_TENANT_ID }],
    })).toThrow()
  })

  it('rejects a mixed evidence list containing one foreign-tenant ref', () => {
    expect(() => agentSkillInputSchema.parse({
      ...VALID_INPUT,
      evidenceRefs: [VALID_EVIDENCE_REF, { ...VALID_EVIDENCE_REF, id: 'evidence-2', tenantId: OTHER_TENANT_ID }],
    })).toThrow()
  })
})

describe('agent skill result envelope contract', () => {
  it('accepts a valid completed result', () => {
    expect(agentSkillResultSchema.parse(completedResult())).toEqual(completedResult())
  })

  it('rejects additional root keys', () => {
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), rawProviderResponse: {} })).toThrow()
  })

  it.each([
    { nested: { apiKey: 'secret' } },
    { nested: { x_api_key: 'secret' } },
    { nested: { 'my-secret-token': 'secret' } },
    { headers: { Authorization: 'Bearer secret' } },
    { prompt: 'You are a sales assistant.' },
    { providerPayload: { rows: [] } },
  ])('rejects credential, prompt, or provider payload channels in result data: %j', (data) => {
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data })).toThrow()
  })

  it('rejects non-JSON-safe or circular result data', () => {
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data: { fn: () => 1 } })).toThrow()
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data: { n: BigInt(1) } })).toThrow()
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data: { n: Number.NaN } })).toThrow()
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data: { n: Number.POSITIVE_INFINITY } })).toThrow()
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data: { gone: undefined } })).toThrow()
    const circular: Record<string, unknown> = { a: 1 }
    circular.self = circular
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), data: circular })).toThrow()
  })

  it('rejects credentials hidden in nested arrays, deep structures, and url queries in result data', () => {
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      data: { batches: [{ headers: { Authorization: 'Bearer secret' } }] },
    })).toThrow()
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      data: { level1: { level2: { level3: [{ apiKey: 'secret' }] } } },
    })).toThrow()
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      data: { batches: [{ providerPayload: { rows: [] } }] },
    })).toThrow()
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      data: { sourceUrl: 'https://catalog.example.com/items?access_token=tok_1' },
    })).toThrow()
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      data: { results: [{ links: ['https://catalog.example.com/items?api_key=SECRET123'] }] },
    })).toThrow()
  })

  it('does not reject ordinary result text merely containing security-related words', () => {
    const result = { ...completedResult(), data: { note: 'security token manufacturers and cookie packaging' } }
    expect(agentSkillResultSchema.parse(result)).toEqual(result)
  })

  it('applies the 1 MiB foundation limit to the full result envelope', () => {
    const base = { ...completedResult(), data: { blob: '' } }
    const accepted = { ...completedResult(), data: { blob: 'x'.repeat(1_048_576 - JSON.stringify(base).length) } }
    expect(agentSkillResultSchema.parse(accepted)).toBeDefined()
    const rejected = { ...completedResult(), data: { blob: 'x'.repeat(1_048_577 - JSON.stringify(base).length) } }
    expect(() => agentSkillResultSchema.parse(rejected)).toThrow()
  })

  it('rejects a failed result without an error', () => {
    const result = { ...completedResult(), status: 'failed', evidenceRefs: [] }
    expect(() => agentSkillResultSchema.parse(result)).toThrow()
  })

  it('accepts a failed result with a sanitized error and no evidence', () => {
    const result = {
      ...completedResult(),
      status: 'failed',
      evidenceRefs: [],
      error: { code: 'PROVIDER_UNAVAILABLE', message: 'Provider request failed.', retryable: true },
    }
    expect(agentSkillResultSchema.parse(result)).toEqual(result)
  })

  it('accepts an optional retry-after hint on errors', () => {
    const result = {
      ...completedResult(),
      status: 'failed',
      evidenceRefs: [],
      error: { code: 'PROVIDER_RATE_LIMIT', message: 'Slow down.', retryable: true, retryAfterSeconds: 30 },
    }
    expect(agentSkillResultSchema.parse(result)).toEqual(result)
  })

  it.each([0, -1, 1.5, '30'])('rejects invalid retry-after hints: %j', (retryAfterSeconds) => {
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      status: 'failed',
      evidenceRefs: [],
      error: { code: 'PROVIDER_RATE_LIMIT', message: 'Slow down.', retryable: true, retryAfterSeconds },
    })).toThrow()
  })

  it.each(['completed', 'needs_review'])('requires at least one evidence ref when status is %s', (status) => {
    expect(() => agentSkillResultSchema.parse({ ...completedResult(), status, evidenceRefs: [] })).toThrow()
  })

  it('allows a stopped result without evidence', () => {
    const result = { ...completedResult(), status: 'stopped', evidenceRefs: [] }
    expect(agentSkillResultSchema.parse(result)).toEqual(result)
  })

  it.each(['lieying/teleport', 'zhiyin/discover-buyers', 'lieying/', 'lieying'])(
    'rejects undeclared or malformed skill ids: %j',
    (skillId) => {
      expect(() => agentSkillResultSchema.parse({ ...completedResult(), skillId })).toThrow()
    },
  )

  it.each([
    { durationMs: Number.NaN },
    { durationMs: Number.POSITIVE_INFINITY },
    { durationMs: 1.5 },
    { durationMs: -1 },
    { toolCalls: Number.NaN },
    { toolCalls: Number.POSITIVE_INFINITY },
    { toolCalls: 1.5 },
    { toolCalls: -1 },
  ])('rejects non-finite, fractional, or negative telemetry: %j', (telemetry) => {
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      telemetry: { ...VALID_TELEMETRY, ...telemetry },
    })).toThrow()
  })

  it('rejects empty model or prompt versions instead of explicit ones', () => {
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      telemetry: { ...VALID_TELEMETRY, modelVersion: '' },
    })).toThrow()
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      telemetry: { ...VALID_TELEMETRY, promptVersion: '' },
    })).toThrow()
  })

  it('accepts an explicit deterministic version marker for non-LLM skills', () => {
    const result = {
      ...completedResult(),
      skillId: 'zhiyin/score-buyer-opportunity',
      telemetry: { durationMs: 3, toolCalls: 0, modelVersion: 'deterministic/score-v2', promptVersion: 'deterministic/score-v2' },
    }
    expect(agentSkillResultSchema.parse(result)).toEqual(result)
  })

  it('accepts any non-duplicating subset of the 26 known skills as next handoffs', () => {
    const result = { ...completedResult(), nextHandoffs: ['zhiyin/score-buyer-opportunity', 'zhiyin/qualify-buyer'] }
    expect(agentSkillResultSchema.parse(result)).toEqual(result)
  })

  it('rejects duplicate handoffs', () => {
    expect(() => agentSkillResultSchema.parse({
      ...completedResult(),
      nextHandoffs: ['zhiyin/score-buyer-opportunity', 'zhiyin/score-buyer-opportunity'],
    })).toThrow()
  })

  it.each(['zhiyin', 'zhiyin/', 'nova/score-buyer-opportunity', 'lieying/teleport', 'zhiyin/discover-buyers'])(
    'rejects malformed or undeclared handoffs: %j',
    (handoff) => {
      expect(() => agentSkillResultSchema.parse({ ...completedResult(), nextHandoffs: [handoff] })).toThrow()
    },
  )

  it('rejects an error object without retryable or with extra keys', () => {
    const base = { ...completedResult(), status: 'failed', evidenceRefs: [] }
    expect(() => agentSkillResultSchema.parse({
      ...base,
      error: { code: 'X', message: 'Failed.' },
    })).toThrow()
    expect(() => agentSkillResultSchema.parse({
      ...base,
      error: { code: 'X', message: 'Failed.', retryable: false, providerPayload: { secret: 'value' } },
    })).toThrow()
  })
})

describe('agent tool error safe-message boundary', () => {
  it('redacts provider url secret query strings and their values', () => {
    const parsed = agentToolErrorSchema.parse({
      code: 'PROVIDER_ERROR',
      message: 'GET https://api.provider.example/maps/search?api_key=SECRET123&query=plumber returned 500',
      retryable: true,
    })
    expect(parsed.message).not.toContain('SECRET123')
    expect(parsed.message).not.toContain('query=plumber')
    expect(parsed.message).not.toContain('?api_key')
    expect(parsed.message).toContain('https://api.provider.example/maps/search')
  })

  it('keeps urls whose query carries no secret-looking keys', () => {
    const parsed = agentToolErrorSchema.parse({
      code: 'PROVIDER_ERROR',
      message: 'GET https://api.provider.example/search?query=plumber&page=2 returned 500',
      retryable: false,
    })
    expect(parsed.message).toContain('query=plumber')
  })

  it('redacts authorization scheme credential values', () => {
    const parsed = agentToolErrorSchema.parse({
      code: 'PROVIDER_ERROR',
      message: 'request failed with Authorization: Bearer tok_abc123 for account',
      retryable: true,
    })
    expect(parsed.message).not.toContain('tok_abc123')
    expect(parsed.message).toContain('authorization: [redacted]')
  })

  it.each([
    'request failed with Authorization=Bearer tok_eq1 for account',
    'request failed with authorization:basic cred_eq2',
    'request failed with AUTHORIZATION:  Token   tok_eq3',
    'request failed with Authorization = bearer tok_eq4',
  ])('redacts authorization value variants: %s', (message) => {
    const parsed = agentToolErrorSchema.parse({ code: 'PROVIDER_ERROR', message, retryable: true })
    expect(parsed.message).not.toMatch(/tok_eq1|cred_eq2|tok_eq3|tok_eq4/)
  })

  it.each([
    ['access_token', 'call failed with access_token=tok_nested'],
    ['private_key', 'handshake used private_key: -----BEGIN KEY-----'],
    ['password', 'login rejected password=hunter2'],
    ['secret', 'config held secret: shhh'],
    ['apiKey', 'provider saw apiKey=key-1'],
    ['token', 'refresh failed with token=tok_secret_1'],
    ['providerPayload', 'dump leaked providerPayload=raw_rows_1'],
    ['provider_payload', 'dump leaked provider_payload: raw_rows_2'],
    ['rawProviderResponse', 'dump leaked rawProviderResponse=raw_json_1'],
    ['raw_provider_response', 'dump leaked raw_provider_response: raw_json_2'],
    ['rawPrompt', 'dump leaked rawPrompt=hidden_instructions_1'],
    ['raw_prompt', 'dump leaked raw_prompt: hidden_instructions_2'],
  ])('redacts %s assignments in error messages', (_key, message) => {
    const parsed = agentToolErrorSchema.parse({ code: 'PROVIDER_ERROR', message, retryable: false })
    expect(parsed.message).toContain('[redacted]')
    expect(parsed.message).not.toContain(message.split(/[=:]/, 2)[1])
  })

  it.each([
    'provider payload schema documentation was updated',
    'raw prompt engineering guides and raw response examples returned no rows',
  ])('does not redact non-assignment prose: %s', (message) => {
    const parsed = agentToolErrorSchema.parse({ code: 'PROVIDER_ERROR', message, retryable: false })
    expect(parsed.message).toBe(message)
  })

  it('preserves ordinary business prose that merely mentions security words', () => {
    const prose = 'search for security token manufacturers and prompt engineering guides returned no rows'
    const parsed = agentToolErrorSchema.parse({ code: 'PROVIDER_ERROR', message: prose, retryable: false })
    expect(parsed.message).toBe(prose)
  })

  it('sanitizes failed result errors at the runtime schema boundary', () => {
    const result = agentSkillResultSchema.parse({
      ...completedResult(),
      status: 'failed',
      evidenceRefs: [],
      error: {
        code: 'PROVIDER_ERROR',
        message: 'GET https://api.provider.example/search?api_key=SECRET123 failed with Authorization: Bearer tok_abc123',
        retryable: true,
      },
    })
    const serialized = JSON.stringify(result.error)
    expect(serialized).not.toContain('SECRET123')
    expect(serialized).not.toContain('tok_abc123')
    expect(result.error).toMatchObject({ code: 'PROVIDER_ERROR', retryable: true })
  })

  it('sanitizes error messages through both manifest adapters instead of bypassing them', () => {
    const secretMessage = 'GET https://api.provider.example/search?api_key=SECRET123 failed with access_token=tok_1'
    const failed = {
      ...completedResult(),
      status: 'failed' as const,
      evidenceRefs: [],
      error: { code: 'PROVIDER_ERROR', message: secretMessage, retryable: true },
    }
    const manifest = toAgentSkillResultManifest(failed)
    expect(JSON.stringify(manifest.error)).not.toContain('SECRET123')
    expect(JSON.stringify(manifest.error)).not.toContain('tok_1')

    const imported = fromAgentSkillResultManifest({
      ...manifest,
      error: { code: 'PROVIDER_ERROR', message: secretMessage, retryable: true },
    })
    expect(JSON.stringify(imported.error)).not.toContain('SECRET123')
    expect(JSON.stringify(imported.error)).not.toContain('tok_1')
    expect(imported.error).toMatchObject({ code: 'PROVIDER_ERROR', retryable: true })
  })

  it('keeps ordinary manifest business text through both adapters', () => {
    const failed = {
      ...completedResult(),
      status: 'failed' as const,
      evidenceRefs: [],
      error: { code: 'PROVIDER_ERROR', message: 'security token manufacturers returned no rows', retryable: false },
    }
    const manifest = toAgentSkillResultManifest(failed)
    expect(manifest.error!.message).toBe('security token manufacturers returned no rows')
    expect(fromAgentSkillResultManifest(manifest).error!.message)
      .toBe('security token manufacturers returned no rows')
  })
})
