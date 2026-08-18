import { describe, expect, it } from 'vitest'

import { XIWEI_PRODUCT_CRITERIA } from '@aivoya/contracts'

import {
  normalizeXiweiObservations,
  type XiweiSegmentEvidence,
} from './xiwei-product-evidence.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222'
const PRODUCT_FILE_ID = '33333333-3333-4333-8333-333333333333'
const PARSE_JOB_ID = '44444444-4444-4444-8444-444444444444'
const KNOWLEDGE_VERSION_ID = '55555555-5555-4555-8555-555555555555'
const SOURCE_SHA = 'a'.repeat(64)
const AS_OF = '2026-08-13T00:00:00.000Z'

function segment(overrides: Partial<XiweiSegmentEvidence> = {}): XiweiSegmentEvidence {
  return {
    segmentId: 'seg-1',
    evidenceId: 'ke-1',
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    knowledgeVersionId: KNOWLEDGE_VERSION_ID,
    sourceType: 'tenant_document',
    sourceId: 'product-file-1',
    claim: 'The datasheet states the fact.',
    capturedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function valueObservation(overrides: Record<string, unknown> = {}) {
  return {
    criterion: 'identity.canonicalName',
    assertionKind: 'VALUE',
    value: 'Aurora 5000',
    reason: 'The datasheet names the product.',
    confidence: 0.9,
    segmentIds: ['seg-1'],
    ...overrides,
  }
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    productFileId: PRODUCT_FILE_ID,
    parseJobId: PARSE_JOB_ID,
    bundleVersion: 'bundle/1',
    sourceFileSha256: SOURCE_SHA,
    capturedAt: '2026-08-02T00:00:00.000Z',
    asOf: AS_OF,
    observations: [],
    segments: [segment()],
    ...overrides,
  }
}

describe('normalizeXiweiObservations', () => {
  it('defaults every criterion to UNKNOWN when no observation exists, never false or empty-observed', () => {
    const bundle = normalizeXiweiObservations(input())

    for (const criterion of XIWEI_PRODUCT_CRITERIA) {
      expect(bundle.facts[criterion].state, criterion).toBe('UNKNOWN')
      expect('value' in bundle.facts[criterion], criterion).toBe(false)
    }
    expect(bundle.facts['capabilities.oem'].state).toBe('UNKNOWN')
    expect(bundle.evaluatedAt).toBe(AS_OF)
    expect(bundle.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(bundle.evidenceRefs).toEqual([])
    expect(bundle.knowledgeVersionIds).toEqual([])
  })

  it('marks an absent boolean capability UNKNOWN instead of guessing FALSE', () => {
    const bundle = normalizeXiweiObservations(input())

    expect(bundle.facts['capabilities.oem']).toMatchObject({ state: 'UNKNOWN' })
    expect(bundle.facts['capabilities.oem']).not.toMatchObject({ value: false })
  })

  it('converts identical compatible observations into one OBSERVED fact with deduped cited evidence', () => {
    const bundle = normalizeXiweiObservations(input({
      observations: [
        valueObservation(),
        valueObservation({ value: '  Aurora   5000 ', confidence: 0.7, reason: 'Second mention.' }),
      ],
    }))

    const fact = bundle.facts['identity.canonicalName']
    expect(fact).toMatchObject({
      state: 'OBSERVED',
      value: 'Aurora 5000',
      evidenceRefs: ['ke-1'],
      confidence: 0.9,
    })
    expect(bundle.evidenceRefs.map((ref) => ref.id)).toEqual(['ke-1'])
    expect(bundle.knowledgeVersionIds).toEqual([KNOWLEDGE_VERSION_ID])
  })

  it('sorts and deduplicates order-insensitive list values while preserving canonical casing', () => {
    const bundle = normalizeXiweiObservations(input({
      observations: [valueObservation({
        criterion: 'identity.aliases',
        value: ['Robot B', 'robot a', 'Robot B', 'Robot A'],
      })],
    }))

    expect(bundle.facts['identity.aliases']).toMatchObject({
      state: 'OBSERVED',
      value: ['Robot A', 'Robot B'],
    })
  })

  it('preserves specification units instead of flattening them into the value', () => {
    const bundle = normalizeXiweiObservations(input({
      observations: [valueObservation({
        criterion: 'capabilities.specifications',
        value: [{ key: 'torque', value: '12', unit: 'Nm' }],
      })],
    }))

    expect(bundle.facts['capabilities.specifications']).toMatchObject({
      state: 'OBSERVED',
      value: [{ key: 'torque', value: '12', unit: 'Nm' }],
    })
  })

  it('marks conflicting cited values CONTRADICTED and preserves both evidence sides', () => {
    const segments = [
      segment(),
      segment({ segmentId: 'seg-2', evidenceId: 'ke-2' }),
    ]
    const bundle = normalizeXiweiObservations(input({
      segments,
      observations: [
        valueObservation(),
        valueObservation({ value: 'Borealis 900', segmentIds: ['seg-2'], reason: 'Conflicting name.' }),
      ],
    }))

    const fact = bundle.facts['identity.canonicalName']
    expect(fact.state).toBe('CONTRADICTED')
    expect('value' in fact).toBe(false)
    expect(fact.evidenceRefs).toEqual(['ke-1'])
    expect(fact.contradiction).toMatchObject({ evidenceRefs: ['ke-2'] })
  })

  it('marks evidence expired at the caller asOf as STALE instead of treating it as current', () => {
    const bundle = normalizeXiweiObservations(input({
      observations: [valueObservation({ expiresAt: '2026-08-01T00:00:00.000Z', observedAt: '2026-07-01T00:00:00.000Z' })],
    }))

    const fact = bundle.facts['identity.canonicalName']
    expect(fact.state).toBe('STALE')
    expect('value' in fact).toBe(false)
    expect(fact.evidenceRefs).toEqual(['ke-1'])
    expect(fact.expiresAt).toBe('2026-08-01T00:00:00.000Z')
  })

  it('does not let an observation extend the expiry of its cited source segment', () => {
    const bundle = normalizeXiweiObservations(input({
      segments: [segment({ expiresAt: '2026-08-01T00:00:00.000Z' })],
      observations: [valueObservation({ expiresAt: '2027-01-01T00:00:00.000Z' })],
    }))

    expect(bundle.facts['identity.canonicalName']).toMatchObject({
      state: 'STALE',
      expiresAt: '2026-08-01T00:00:00.000Z',
    })
  })

  it('converts an explicitly cited NOT_APPLICABLE assertion into a cited NOT_APPLICABLE fact', () => {
    const bundle = normalizeXiweiObservations(input({
      observations: [{
        criterion: 'capabilities.odm',
        assertionKind: 'NOT_APPLICABLE',
        reason: 'The offer sheet states ODM is not offered.',
        confidence: 0.8,
        segmentIds: ['seg-1'],
      }],
    }))

    const fact = bundle.facts['capabilities.odm']
    expect(fact.state).toBe('NOT_APPLICABLE')
    expect(fact.evidenceRefs).toEqual(['ke-1'])
    expect(fact.confidence).toBe(0.8)
    expect('value' in fact).toBe(false)
  })

  it('normalizes an expired cited NOT_APPLICABLE observation to STALE', () => {
    const bundle = normalizeXiweiObservations(input({
      observations: [{
        criterion: 'capabilities.odm',
        assertionKind: 'NOT_APPLICABLE',
        reason: 'The expired sheet states ODM is not offered.',
        confidence: 0.8,
        segmentIds: ['seg-1'],
        observedAt: '2025-01-01T00:00:00.000Z',
        expiresAt: '2026-01-01T00:00:00.000Z',
      }],
    }))

    expect(bundle.facts['capabilities.odm'].state).toBe('STALE')
    expect(bundle.facts['capabilities.odm'].expiresAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('treats a cited NOT_APPLICABLE assertion that conflicts with a current value as CONTRADICTED', () => {
    const segments = [
      segment(),
      segment({ segmentId: 'seg-2', evidenceId: 'ke-2' }),
    ]
    const bundle = normalizeXiweiObservations(input({
      segments,
      observations: [
        valueObservation({ criterion: 'capabilities.oem', value: true }),
        {
          criterion: 'capabilities.oem',
          assertionKind: 'NOT_APPLICABLE',
          reason: 'Another page says OEM does not apply.',
          confidence: 0.6,
          segmentIds: ['seg-2'],
        },
      ],
    }))

    const fact = bundle.facts['capabilities.oem']
    expect(fact.state).toBe('CONTRADICTED')
    expect(fact.evidenceRefs).toEqual(['ke-1'])
    expect(fact.contradiction?.evidenceRefs).toEqual(['ke-2'])
  })

  it('produces INFERRED only through an explicitly registered versioned rule with cited inputs', () => {
    const withoutRule = normalizeXiweiObservations(input({
      observations: [valueObservation()],
    }))
    expect(withoutRule.facts['identity.productFamilies'].state).toBe('UNKNOWN')

    const withRule = normalizeXiweiObservations(input({
      observations: [valueObservation()],
      inferenceRules: [{
        ruleId: 'xiwei/product-family-from-name/1',
        criterion: 'identity.productFamilies',
        derive: () => ({ value: ['Aurora'], inputEvidenceRefs: ['ke-1'] }),
      }],
    }))

    const fact = withRule.facts['identity.productFamilies']
    expect(fact).toMatchObject({
      state: 'INFERRED',
      value: ['Aurora'],
      derivation: { ruleId: 'xiwei/product-family-from-name/1', inputEvidenceRefs: ['ke-1'] },
    })
  })

  it('rejects an inference rule that cites evidence outside the normalized closure', () => {
    expect(() => normalizeXiweiObservations(input({
      observations: [valueObservation()],
      inferenceRules: [{
        ruleId: 'xiwei/product-family-from-name/1',
        criterion: 'identity.productFamilies',
        derive: () => ({ value: ['Aurora'], inputEvidenceRefs: ['ke-missing'] }),
      }],
    }))).toThrow('XIWEI_INFERENCE_CLOSURE_GAP')
  })

  it('rejects duplicate inference rule identities before ordering can affect the result', () => {
    expect(() => normalizeXiweiObservations(input({
      observations: [valueObservation()],
      inferenceRules: [
        {
          ruleId: 'xiwei/product-family-from-name/1',
          criterion: 'identity.productFamilies',
          derive: () => ({ value: ['First'], inputEvidenceRefs: ['ke-1'] }),
        },
        {
          ruleId: 'xiwei/product-family-from-name/1',
          criterion: 'identity.productFamilies',
          derive: () => ({ value: ['Second'], inputEvidenceRefs: ['ke-1'] }),
        },
      ],
    }))).toThrow('XIWEI_DUPLICATE_INFERENCE_RULE:xiwei/product-family-from-name/1')
  })

  it('rejects an inference rule that cites a known segment which did not ground any normalized fact', () => {
    expect(() => normalizeXiweiObservations(input({
      segments: [
        segment(),
        segment({ segmentId: 'seg-unused', evidenceId: 'ke-unused', confidence: undefined }),
      ],
      observations: [valueObservation()],
      inferenceRules: [{
        ruleId: 'xiwei/product-family-from-name/1',
        criterion: 'identity.productFamilies',
        derive: () => ({ value: ['Invented family'], inputEvidenceRefs: ['ke-unused'] }),
      }],
    }))).toThrow('XIWEI_INFERENCE_CLOSURE_GAP')
  })

  it('rejects observations that cite segments absent from the extraction evidence', () => {
    expect(() => normalizeXiweiObservations(input({
      observations: [valueObservation({ segmentIds: ['seg-ghost'] })],
    }))).toThrow('XIWEI_UNGROUNDED_SEGMENT')
  })

  it('rejects segments owned by another tenant', () => {
    expect(() => normalizeXiweiObservations(input({
      segments: [segment({ tenantId: '99999999-9999-4999-8999-999999999999' })],
      observations: [valueObservation()],
    }))).toThrow('XIWEI_CROSS_TENANT_EVIDENCE')
  })

  it('rejects segments scoped to another product', () => {
    expect(() => normalizeXiweiObservations(input({
      segments: [segment({ productId: '99999999-9999-4999-8999-999999999999' })],
      observations: [valueObservation()],
    }))).toThrow('XIWEI_EVIDENCE_SCOPE_MISMATCH')
  })

  it('rejects duplicate canonical evidence identities across segments', () => {
    expect(() => normalizeXiweiObservations(input({
      segments: [segment(), segment({ segmentId: 'seg-2' })],
      observations: [valueObservation()],
    }))).toThrow('XIWEI_DUPLICATE_EVIDENCE_IDENTITY')
  })

  it('rejects evidence that only exists in the future relative to the caller asOf', () => {
    expect(() => normalizeXiweiObservations(input({
      segments: [segment({ observedAt: '2026-09-01T00:00:00.000Z' })],
      observations: [valueObservation({ observedAt: '2026-09-01T00:00:00.000Z' })],
    }))).toThrow('XIWEI_FUTURE_EVIDENCE')
  })

  it('rejects invalid segment timestamps with a stable domain error before temporal derivation', () => {
    expect(() => normalizeXiweiObservations(input({
      segments: [segment({ expiresAt: 'not-a-real-date' })],
      observations: [valueObservation()],
    }))).toThrow('XIWEI_SEGMENT_EXPIRES_AT_INVALID:ke-1')
  })

  it('rejects a value whose type is incompatible with the criterion', () => {
    expect(() => normalizeXiweiObservations(input({
      observations: [valueObservation({ criterion: 'capabilities.oem', value: 'yes' })],
    }))).toThrow('XIWEI_OBSERVATION_INVALID')

    expect(() => normalizeXiweiObservations(input({
      observations: [valueObservation({ criterion: 'identity.unknown', value: 'x' })],
    }))).toThrow('XIWEI_OBSERVATION_INVALID')
  })

  it('produces an identical fingerprint for reordered observations and segments', () => {
    const segments = [
      segment(),
      segment({ segmentId: 'seg-2', evidenceId: 'ke-2' }),
    ]
    const observations = [
      valueObservation({ criterion: 'identity.aliases', value: ['A', 'B'] }),
      valueObservation({ criterion: 'identity.industries', value: ['CNC'], segmentIds: ['seg-2'] }),
    ]
    const first = normalizeXiweiObservations(input({ segments, observations }))
    const second = normalizeXiweiObservations(input({
      segments: [...segments].reverse(),
      observations: [...observations].reverse(),
    }))

    expect(second.fingerprint).toBe(first.fingerprint)
    expect(second.facts).toEqual(first.facts)
  })

  it('produces identical list values and fingerprints when case variants are reordered', () => {
    const first = normalizeXiweiObservations(input({
      observations: [valueObservation({
        criterion: 'identity.aliases',
        value: ['robot a', 'Robot A', 'Robot B'],
      })],
    }))
    const second = normalizeXiweiObservations(input({
      observations: [valueObservation({
        criterion: 'identity.aliases',
        value: ['Robot B', 'Robot A', 'robot a'],
      })],
    }))

    expect(second.facts['identity.aliases']).toEqual(first.facts['identity.aliases'])
    expect(second.fingerprint).toBe(first.fingerprint)
  })
})
