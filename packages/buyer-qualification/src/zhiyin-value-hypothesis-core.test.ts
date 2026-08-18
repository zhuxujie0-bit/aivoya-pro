import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  toZhiyinValueHypothesisInputManifest,
  fromZhiyinValueHypothesisResultManifest,
  toZhiyinValueHypothesisResultManifest,
  zhiyinValueHypothesisArtifactSchema,
  zhiyinValueHypothesisReviewArtifactSchema,
} from '@aivoya/contracts'

import { executeZhiyinValueHypothesis } from './zhiyin-value-hypothesis-core.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const RUN = '33333333-3333-4333-8333-333333333333'
const VALUE_RUN = '77777777-7777-4777-8777-777777777777'
const AS_OF = '2026-08-14T00:00:00.000Z'

type QualificationFixture = {
  artifactId: string
  artifactType: string
  schemaVersion: string
  version: string
  fingerprint: string
  contentFingerprint: string
  tenantId: string
  entityId: string
  canonicalInput: {
    productQualificationProfileVersion: string
    productQualificationProfileFingerprint: string
  }
  [key: string]: unknown
}

function qualificationFixture(): QualificationFixture {
  const fixtureUrl = new URL('../../agent-contracts/agents/zhiyin/skills/qualify-buyer/fixtures/success.json', import.meta.url)
  return JSON.parse(readFileSync(fixtureUrl, 'utf8')).data.artifact
}

function fullRef(id: string, approval = false) {
  return {
    id,
    tenantId: TENANT,
    referenceKind: approval ? 'human_review' : 'canonical_external',
    sourceType: approval ? 'human' : 'trade',
    sourceId: `source-${id}`,
    claim: approval ? 'A human reviewer approved this wording.' : `Fixture claim for ${id}.`,
    capturedAt: '2026-08-10T00:00:00.000Z',
    confidence: approval ? 0.95 : 0.9,
    ...(approval ? { observedAt: '2026-08-10T00:00:00.000Z' } : {}),
  }
}

function valueInput(overrides: { unresolved?: boolean } = {}) {
  const qualificationArtifact = qualificationFixture()
  const assertion = (metric: string) => overrides.unresolved
    ? []
    : [{
      state: 'OBSERVED',
      basis: metric === 'REPEAT_PURCHASE_FREQUENCY'
        ? { kind: 'FREQUENCY', unit: 'orders/year' }
        : metric === 'SELLER_ADDRESSABLE_SHARE'
          ? { kind: 'RATIO' }
          : { kind: 'MONETARY', currency: 'USD' },
      lowerBound: metric === 'SELLER_ADDRESSABLE_SHARE' ? 0.1 : 1,
      upperBound: metric === 'SELLER_ADDRESSABLE_SHARE' ? 0.5 : 100,
      evidenceRefs: ['ev-1'],
      reason: `Observed ${metric} fixture range.`,
    }]
  const evidenceRefs = [fullRef('ev-1'), fullRef('ev-approval', true)]
  return {
    context: {
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'zhiyin',
      agentRunId: RUN,
      skillRunId: VALUE_RUN,
      productProfileVersion: qualificationArtifact.canonicalInput.productQualificationProfileVersion,
      productProfileFingerprint: qualificationArtifact.canonicalInput.productQualificationProfileFingerprint,
      idempotencyKey: 'zhiyin-value-fixture',
      asOf: AS_OF,
    },
    data: {
      qualificationArtifact: {
        artifactId: qualificationArtifact.artifactId,
        artifactType: qualificationArtifact.artifactType,
        schemaVersion: qualificationArtifact.schemaVersion,
        version: qualificationArtifact.version,
        fingerprint: qualificationArtifact.fingerprint,
        contentFingerprint: qualificationArtifact.contentFingerprint,
        tenantId: qualificationArtifact.tenantId,
        entityId: qualificationArtifact.entityId,
      },
      qualificationEvidenceIds: ['ev-1'],
      opportunityValue: {
        evidence: [
          { id: 'ev-1', tenantId: TENANT, structured: true, confidence: 0.9, observedAt: '2026-08-10T00:00:00.000Z' },
          { id: 'ev-approval', tenantId: TENANT, structured: true, confidence: 0.95, observedAt: '2026-08-10T00:00:00.000Z' },
        ],
        assertions: {
          ANNUAL_CATEGORY_DEMAND: assertion('ANNUAL_CATEGORY_DEMAND'),
          PROBABLE_ORDER_SIZE: assertion('PROBABLE_ORDER_SIZE'),
          REPEAT_PURCHASE_FREQUENCY: assertion('REPEAT_PURCHASE_FREQUENCY'),
          SELLER_ADDRESSABLE_SHARE: assertion('SELLER_ADDRESSABLE_SHARE'),
        },
      },
      hypothesis: { text: 'This may improve replenishment planning.', evidenceIds: ['ev-1'] },
      buyerNeed: { text: 'The buyer may need a steadier supply.', evidenceIds: ['ev-1'] },
      sellerCapability: { text: 'The seller could provide scheduled replenishment.', evidenceIds: ['ev-1'] },
      outcome: { text: 'This could reduce stockout risk.', evidenceIds: ['ev-1'] },
      approvedProof: { text: 'A pilot can use the documented replenishment workflow.', evidenceIds: ['ev-1'], approvalEvidenceIds: ['ev-approval'] },
      approvedCta: { text: 'Would a short pilot review be useful?', evidenceIds: ['ev-1'], approvalEvidenceIds: ['ev-approval'] },
      language: 'en',
      channel: 'email',
      channelContext: 'Initial qualification email.',
      invalidationConditions: [{ condition: 'Invalidate if current demand falls outside the range.', evidenceIds: ['ev-1'] }],
    },
    evidenceRefs,
  }
}

describe('zhiyin value-hypothesis core', () => {
  it('forms one completed value_hypothesis for a PRIORITY qualification', () => {
    const execution = executeZhiyinValueHypothesis(valueInput(), qualificationFixture(), valueInput().evidenceRefs)

    expect(execution.result.status).toBe('completed')
    expect(execution.result.nextHandoffs).toEqual([])
    expect(execution.domainMutations).toEqual([])
    expect(execution.artifacts).toHaveLength(1)
    expect(zhiyinValueHypothesisArtifactSchema.parse(execution.artifacts[0]!.canonicalJson)).toBeTruthy()
    expect(execution.result.evidenceRefs.map(({ id }) => id)).toEqual(['ev-1', 'ev-approval'])
  })

  it('emits one independent review artifact when value ranges are unresolved', () => {
    const input = valueInput({ unresolved: true })
    const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), input.evidenceRefs)

    expect(execution.result.status).toBe('needs_review')
    expect(execution.result.nextHandoffs).toEqual([])
    expect(execution.domainMutations).toEqual([])
    expect(execution.artifacts).toHaveLength(1)
    expect(zhiyinValueHypothesisReviewArtifactSchema.parse(execution.artifacts[0]!.canonicalJson)).toBeTruthy()
    expect('reviewArtifact' in execution.result.data).toBe(true)
  })

  it('rejects future evidence and projects no artifact or evidence', () => {
    const input = valueInput()
    input.evidenceRefs[0]!.capturedAt = '2026-08-15T00:00:00.000Z'
    const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), input.evidenceRefs)

    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
    expect(execution.domainMutations).toEqual([])
  })

  it('rejects critical absent-versus-false evidence byte drift', () => {
    const input = valueInput()
    const changedRefs = input.evidenceRefs.map((ref) => ref.id === 'ev-1' ? { ...ref, critical: false } : ref)
    const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), changedRefs)

    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
  })

  it('rejects equivalent non-UTC value evidence timestamps', () => {
    const input = valueInput()
    input.data.opportunityValue.evidence[0]!.observedAt = '2026-08-09T20:00:00.000-04:00'
    const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), input.evidenceRefs)

    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
  })

  it('rejects equivalent non-UTC context as-of against restored qualification', () => {
    const input = valueInput()
    input.context.asOf = '2026-08-13T20:00:00.000-04:00'
    const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), input.evidenceRefs)

    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
  })

  it('rejects a restored qualification evaluatedAt with equivalent noncanonical text', () => {
    const input = valueInput()
    const qualification = qualificationFixture()
    ;(qualification.canonicalInput as { evaluatedAt: string }).evaluatedAt = '2026-08-13T20:00:00.000-04:00'
    const execution = executeZhiyinValueHypothesis(input, qualification, input.evidenceRefs)

    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
  })

  it('rejects value evidence ids that are cited but missing from the value evidence set', () => {
    const input = valueInput()
    input.data.opportunityValue.evidence = input.data.opportunityValue.evidence.filter(({ id }) => id !== 'ev-1')
    const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), input.evidenceRefs)

    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
  })

  it('serializes the public input with strict snake_case value fields', () => {
    const input = valueInput()
    const manifest = toZhiyinValueHypothesisInputManifest(input)

    expect(manifest.data).not.toHaveProperty('qualificationArtifact')
    expect(manifest.data).toHaveProperty('qualification_artifact')
    expect(manifest.data).toHaveProperty('qualification_evidence_ids')
    expect(manifest.data).toHaveProperty('opportunity_value')
    expect(manifest.data.opportunity_value).toHaveProperty('assertions')
    expect(manifest.data.opportunity_value.assertions.ANNUAL_CATEGORY_DEMAND[0]).toHaveProperty('evidence_refs')
  })

  it('round-trips completed and review result manifests without camelCase leakage', () => {
    for (const unresolved of [false, true]) {
      const input = valueInput({ unresolved })
      const execution = executeZhiyinValueHypothesis(input, qualificationFixture(), input.evidenceRefs)
      const manifest = toZhiyinValueHypothesisResultManifest(execution.result)
      expect(JSON.stringify(manifest)).not.toMatch(/artifactId|reviewArtifact|evidenceRefs|nextHandoffs/)
      expect(fromZhiyinValueHypothesisResultManifest(manifest)).toEqual(execution.result)
    }
  })
})
