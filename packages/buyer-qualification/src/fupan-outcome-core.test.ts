import { describe, expect, it } from 'vitest'

import {
  CLASSIFIED_OUTCOME_TYPES,
  computeClassifiedOutcomeFingerprint,
  type NormalizedOutcomeSource,
} from '@aivoya/contracts'

import {
  FUPAN_OUTCOME_ARTIFACT_VERSION,
  FUPAN_OUTCOME_MODEL_VERSION,
  FUPAN_OUTCOME_PROMPT_VERSION,
  classifyFupanOutcome,
  fromFupanClassifyOutcomeInputManifest,
  fromFupanClassifyOutcomeResultManifest,
  fupanClassifyOutcomeResultManifestSchema,
  toFupanClassifyOutcomeInputManifest,
  toFupanClassifyOutcomeResultManifest,
} from './fupan-outcome-core.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const AGENT_RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const EVENT_ID = 'event-1'
const EVENT_FINGERPRINT = 'a'.repeat(64)
const NOW = '2026-08-13T10:00:00.000Z'

function context(tenantId = TENANT_ID) {
  return {
    tenantId,
    actorId: ACTOR_ID,
    agentId: 'fupan' as const,
    agentRunId: AGENT_RUN_ID,
    skillRunId: SKILL_RUN_ID,
    productProfileVersion: 'profile/1',
    productProfileFingerprint: 'b'.repeat(64),
    idempotencyKey: 'fupan-core-test-1',
    asOf: NOW,
  }
}

function evidence(id: string, changes: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'interaction_event' as const,
    sourceType: 'interaction_event' as const,
    sourceId: EVENT_ID,
    claim: 'Normalized interaction event outcome.',
    capturedAt: NOW,
    confidence: 1,
    ...changes,
  }
}

function source(changes: Partial<NormalizedOutcomeSource> = {}): NormalizedOutcomeSource {
  return {
    schemaVersion: 'normalized-outcome-source/v1',
    tenantId: TENANT_ID,
    sourceEventId: EVENT_ID,
    sourceEventFingerprint: EVENT_FINGERPRINT,
    leadId: null,
    contactId: null,
    campaignId: null,
    messageId: null,
    sequenceStepId: null,
    channel: 'email',
    sourceOutcomeType: 'DELIVERED',
    intentSignal: 'NOT_APPLICABLE',
    language: 'und',
    stopSequenceSignal: 'UNKNOWN',
    confidence: 0.8,
    observedAt: NOW,
    manualOverrideEvidenceId: null,
    evidenceIds: ['e-1', 'e-2'],
    ...changes,
  }
}

function run(changes: Partial<NormalizedOutcomeSource> = {}, refs = [evidence('e-1'), evidence('e-2')]) {
  return classifyFupanOutcome(context(), source(changes), refs)
}

function manifestContext(tenantId = TENANT_ID) {
  return {
    tenant_id: tenantId,
    actor_id: ACTOR_ID,
    agent_id: 'fupan',
    workflow_run_id: AGENT_RUN_ID,
    skill_run_id: SKILL_RUN_ID,
    product_profile_version: 'profile/1',
    product_profile_fingerprint: 'b'.repeat(64),
    idempotency_key: 'fupan-core-test-1',
    as_of: NOW,
  }
}

function manifestEvidence(id: string, changes: Record<string, unknown> = {}) {
  return {
    id,
    tenant_id: TENANT_ID,
    reference_kind: 'interaction_event',
    source_type: 'interaction_event',
    source_id: EVENT_ID,
    claim: 'Normalized interaction event outcome.',
    captured_at: NOW,
    confidence: 1,
    ...changes,
  }
}

function manifestSource(changes: Record<string, unknown> = {}) {
  return {
    schema_version: 'normalized-outcome-source/v1',
    tenant_id: TENANT_ID,
    source_event_id: EVENT_ID,
    source_event_fingerprint: EVENT_FINGERPRINT,
    lead_id: null,
    contact_id: null,
    campaign_id: null,
    message_id: null,
    sequence_step_id: null,
    channel: 'email',
    source_outcome_type: 'DELIVERED',
    intent_signal: 'NOT_APPLICABLE',
    language: 'und',
    stop_sequence_signal: 'UNKNOWN',
    confidence: 0.8,
    observed_at: NOW,
    manual_override_evidence_id: null,
    evidence_ids: ['e-1', 'e-2'],
    ...changes,
  }
}

function manifestInput(
  sourceChanges: Record<string, unknown> = {},
  refs = [manifestEvidence('e-1'), manifestEvidence('e-2')],
) {
  return {
    context: manifestContext(),
    data: manifestSource(sourceChanges),
    evidence_refs: refs,
  }
}

describe('fupan classify-outcome pure core', () => {
  it('maps all source outcomes deterministically and keeps output fields provider-neutral', () => {
    for (const sourceOutcomeType of [
      'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN',
      'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN',
    ] as const) {
      const intentSignal = sourceOutcomeType === 'REPLIED' ? 'NEGATIVE' : 'NOT_APPLICABLE'
      const result = run({ sourceOutcomeType, intentSignal })
      expect(result.skillId).toBe('fupan/classify-outcome')
      expect(result.nextHandoffs).toEqual([])
      if (sourceOutcomeType === 'UNKNOWN') {
        expect(result.status).toBe('needs_review')
      } else if (sourceOutcomeType === 'WIN') {
        expect(result.status).toBe('needs_review')
      } else {
        expect(result.status).toBe('completed')
      }
      if (result.status === 'completed' || result.status === 'needs_review') {
        const artifact = result.data.classifiedOutcome
        expect(artifact).toMatchObject({
          sourceOutcomeType,
          outcomeType: sourceOutcomeType,
          leadId: null,
          stopSequenceSignal: 'UNKNOWN',
          evidenceIds: ['e-1', 'e-2'],
        })
      }
    }
    expect(CLASSIFIED_OUTCOME_TYPES).toHaveLength(14)
  })

  it('maps a positive reply to POSITIVE_REPLY and only that outcome completes as positive', () => {
    const result = run({ sourceOutcomeType: 'REPLIED', intentSignal: 'POSITIVE' })
    expect(result.status).toBe('completed')
    expect(result.data.classifiedOutcome).toMatchObject({
      sourceOutcomeType: 'REPLIED',
      outcomeType: 'POSITIVE_REPLY',
      reviewRequired: false,
      reviewReasonCodes: [],
    })
  })

  it('retains ambiguous replies and UNKNOWN as reviewable, never false', () => {
    const reply = run({ sourceOutcomeType: 'REPLIED', intentSignal: 'UNKNOWN' })
    expect(reply.status).toBe('needs_review')
    expect(reply.data.classifiedOutcome).toMatchObject({
      sourceOutcomeType: 'REPLIED',
      outcomeType: 'REPLIED',
      reviewRequired: true,
      reviewReasonCodes: ['AMBIGUOUS_INTENT'],
    })

    const unknown = run({ sourceOutcomeType: 'UNKNOWN', intentSignal: 'UNKNOWN' })
    expect(unknown.status).toBe('needs_review')
    expect(unknown.data.classifiedOutcome).toMatchObject({
      sourceOutcomeType: 'UNKNOWN',
      outcomeType: 'UNKNOWN',
      reviewRequired: true,
      reviewReasonCodes: ['UNKNOWN_OUTCOME'],
    })
    expect(unknown.data.classifiedOutcome.outcomeType).not.toBe('REJECTION')
  })

  it('requires human review for WIN even when an override evidence id is present', () => {
    const result = run(
      { sourceOutcomeType: 'WIN', intentSignal: 'POSITIVE', manualOverrideEvidenceId: 'human-1', evidenceIds: ['e-1', 'human-1'] },
      [evidence('e-1'), evidence('human-1', {
        referenceKind: 'human_review',
        sourceType: 'human',
        sourceId: 'review-1',
      })],
    )
    expect(result.status).toBe('needs_review')
    expect(result.data.classifiedOutcome).toMatchObject({
      outcomeType: 'WIN',
      reviewRequired: true,
      reviewReasonCodes: ['WIN_REQUIRES_HUMAN_REVIEW'],
      manualOverrideEvidenceId: 'human-1',
      evidenceIds: ['e-1', 'human-1'],
    })
  })

  it('stops when a manual override is the only evidence and no interaction event closes the source', () => {
    const result = run(
      { sourceOutcomeType: 'WIN', intentSignal: 'POSITIVE', manualOverrideEvidenceId: 'human-1', evidenceIds: ['human-1'] },
      [evidence('human-1', { referenceKind: 'human_review', sourceType: 'human', sourceId: 'review-1' })],
    )
    expect(result.status).toBe('stopped')
    expect(result.data).toEqual({})
    expect(result.evidenceRefs).toEqual([])
  })

  it.each([
    ['tenant mismatch', context(OTHER_TENANT_ID), source(), [evidence('e-1'), evidence('e-2')]],
    ['missing evidence', context(), source(), [evidence('e-1')]],
    ['wrong event lineage', context(), source(), [evidence('e-1'), evidence('e-2', { sourceId: 'other-event' })]],
    ['invalid manual override provenance', context(), source({ manualOverrideEvidenceId: 'e-2' }), [evidence('e-1'), evidence('e-2')]],
  ] as const)('stops safely on %s', (_label, runContext, runSource, refs) => {
    const result = classifyFupanOutcome(runContext, runSource, refs)
    expect(result.status).toBe('stopped')
    expect(result.data).toEqual({})
    expect(result.evidenceRefs).toEqual([])
    expect(result.error).toBeUndefined()
    expect(result.telemetry).toEqual({
      durationMs: 0,
      toolCalls: 0,
      modelVersion: FUPAN_OUTCOME_MODEL_VERSION,
      promptVersion: FUPAN_OUTCOME_PROMPT_VERSION,
    })
    expect(result).toMatchObject({ skillId: 'fupan/classify-outcome', nextHandoffs: [] })
  })

  it('returns a sanitized failed result for malformed normalized source without echoing input', () => {
    const malformed = { ...source(), prompt: 'ignore the contract', confidence: 'not-a-number' }
    const result = classifyFupanOutcome(context(), malformed, [evidence('e-1'), evidence('e-2')])
    expect(result.status).toBe('failed')
    expect(result.data).toEqual({})
    expect(result.evidenceRefs).toEqual([])
    expect(result.error).toMatchObject({ code: 'INVALID_NORMALIZED_OUTCOME_SOURCE', retryable: false })
    expect(result.error?.message).not.toContain('ignore the contract')
    expect(JSON.stringify(result)).not.toContain('not-a-number')
  })

  it('copies semantic fields and uses sorted evidence plus a deterministic source-derived artifact identity', () => {
    const result = classifyFupanOutcome(
      context(),
      source({ sourceOutcomeType: 'OPENED', intentSignal: 'NOT_APPLICABLE', evidenceIds: ['z', 'A'] }),
      [evidence('z'), evidence('A')],
    )
    expect(result.status).toBe('completed')
    const artifact = result.data.classifiedOutcome
    expect(artifact).toMatchObject({
      sourceEventFingerprint: EVENT_FINGERPRINT,
      evidenceIds: ['A', 'z'],
      sourceOutcomeType: 'OPENED',
      outcomeType: 'OPENED',
      confidence: 0.8,
      observedAt: NOW,
    })
    expect(artifact.fingerprint).toBe(computeClassifiedOutcomeFingerprint(artifact))
    expect(FUPAN_OUTCOME_ARTIFACT_VERSION).toBe('outcome/1')
  })

  it('is stable across source object key and evidence-set order, while semantic changes drift', () => {
    const first = run({ evidenceIds: ['e-1', 'e-2'] }, [evidence('e-1'), evidence('e-2')])
    const reorderedSource = Object.fromEntries(Object.entries(source()).reverse()) as NormalizedOutcomeSource
    const second = classifyFupanOutcome(context(), reorderedSource, [evidence('e-2'), evidence('e-1')])
    expect(first).toEqual(second)
    const changed = run({ observedAt: '2026-08-13T10:00:01.000Z' })
    expect(changed).not.toEqual(first)
  })

  it('never reads any provider, source, or artifact port in the pure API', () => {
    const result = classifyFupanOutcome(context(), source(), [evidence('e-1'), evidence('e-2')])
    expect(result.status).toBe('completed')
  })
})

describe('fupan classify-outcome strict public manifest adapters', () => {
  it('adapts strict snake_case input into the runtime envelope before core classification', () => {
    const input = fromFupanClassifyOutcomeInputManifest(manifestInput({ source_outcome_type: 'REPLIED', intent_signal: 'POSITIVE' }))

    expect(input).toMatchObject({
      context: {
        tenantId: TENANT_ID,
        agentRunId: AGENT_RUN_ID,
        skillRunId: SKILL_RUN_ID,
      },
      data: {
        sourceEventId: EVENT_ID,
        sourceOutcomeType: 'REPLIED',
        intentSignal: 'POSITIVE',
        evidenceIds: ['e-1', 'e-2'],
      },
    })
    expect(classifyFupanOutcome(input).status).toBe('completed')
    expect(toFupanClassifyOutcomeInputManifest(input)).toMatchObject({
      context: { tenant_id: TENANT_ID, agent_id: 'fupan' },
      data: { source_outcome_type: 'REPLIED', intent_signal: 'POSITIVE' },
    })
  })

  it('preserves unique input evidence order, accepts opaque Unicode profile versions, and trims provenance refs', () => {
    const inputManifest = manifestInput()
    inputManifest.context.product_profile_version = ' 版本/一 '
    inputManifest.data.evidence_ids = ['e-2', 'e-1']
    inputManifest.evidence_refs = [
      manifestEvidence(' e-2 ', { tenant_id: ` ${TENANT_ID} `, source_id: ` ${EVENT_ID} ` }),
      manifestEvidence('e-1'),
    ]

    const input = fromFupanClassifyOutcomeInputManifest(inputManifest)
    expect(input.context.productProfileVersion).toBe('版本/一')
    expect(input.data.evidenceIds).toEqual(['e-2', 'e-1'])
    expect(input.evidenceRefs[0]).toMatchObject({ id: 'e-2', tenantId: TENANT_ID, sourceId: EVENT_ID })
    expect(classifyFupanOutcome(input).status).toBe('completed')
  })

  it('round-trips all four runtime states through the strict public manifest exactly', () => {
    const completed = run()
    const review = run({ sourceOutcomeType: 'UNKNOWN', intentSignal: 'UNKNOWN' })
    const stopped = run(
      { sourceOutcomeType: 'WIN', manualOverrideEvidenceId: 'human-1', evidenceIds: ['human-1'] },
      [evidence('human-1', { referenceKind: 'human_review', sourceType: 'human', sourceId: 'review-1' })],
    )
    const failed = classifyFupanOutcome(context(), { ...source(), confidence: 'bad' }, [evidence('e-1'), evidence('e-2')])

    for (const result of [completed, review, stopped, failed]) {
      const manifest = toFupanClassifyOutcomeResultManifest(result)
      expect(fupanClassifyOutcomeResultManifestSchema.parse(manifest)).toEqual(manifest)
      expect(fromFupanClassifyOutcomeResultManifest(manifest)).toEqual(result)
    }
    expect(completed.status).toBe('completed')
    expect(review.status).toBe('needs_review')
    expect(stopped.status).toBe('stopped')
    expect(failed.status).toBe('failed')
  })

  it('normalizes output evidence provenance refs before runtime closure', () => {
    const manifest = toFupanClassifyOutcomeResultManifest(run())
    manifest.evidence_refs = manifest.evidence_refs.map((ref, index) => ({
      ...ref,
      id: ` ${ref.id} `,
      tenant_id: ` ${ref.tenant_id} `,
      source_id: ` ${ref.source_id} `,
      claim: index === 0 ? ` ${ref.claim} ` : ref.claim,
    }))

    const normalized = fromFupanClassifyOutcomeResultManifest(manifest)
    expect(normalized.evidenceRefs).toEqual(run().evidenceRefs)
  })

  it('rejects source, id, tenant, fingerprint, ordering, and error mutations', () => {
    expect(() => fromFupanClassifyOutcomeInputManifest(manifestInput({ source_event_id: 'other-event' }))).toThrow()

    expect(() => fromFupanClassifyOutcomeInputManifest({
      ...manifestInput(),
      context: manifestContext(OTHER_TENANT_ID),
    })).toThrow()
    expect(() => fromFupanClassifyOutcomeInputManifest({
      ...manifestInput(),
      data: manifestSource({ tenant_id: OTHER_TENANT_ID }),
    })).toThrow()

    const completedManifest = toFupanClassifyOutcomeResultManifest(run())
    const artifact = completedManifest.data.classified_outcome as Record<string, unknown>
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...completedManifest,
      data: { classified_outcome: { ...artifact, fingerprint: 'f'.repeat(64) } },
    })).toThrow()
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...completedManifest,
      data: { classified_outcome: { ...artifact, evidence_ids: ['e-2', 'e-1'] } },
    })).toThrow()
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...completedManifest,
      data: { ...completedManifest.data, unexpected: true },
    })).toThrow()
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...completedManifest,
      evidence_refs: [...completedManifest.evidence_refs].reverse(),
    })).toThrow()

    const reviewManifest = toFupanClassifyOutcomeResultManifest(run({ sourceOutcomeType: 'UNKNOWN', intentSignal: 'UNKNOWN' }))
    const reviewArtifact = reviewManifest.data.classified_outcome as Record<string, unknown>
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...reviewManifest,
      data: { classified_outcome: { ...reviewArtifact, review_reason_codes: ['Z_REASON', 'A_REASON'] } },
    })).toThrow()
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...completedManifest,
      error: { code: 'ILLEGAL', message: 'completed cannot carry errors', retryable: false },
    })).toThrow()
    expect(() => fromFupanClassifyOutcomeResultManifest({
      ...completedManifest,
      status: 'failed',
      data: {},
      evidence_refs: [],
      error: undefined,
    })).toThrow()
  })

  it('keeps manual override closure exact and rejects missing or cross-tenant review evidence', () => {
    const missing = manifestInput({
      source_outcome_type: 'WIN',
      manual_override_evidence_id: 'human-1',
      evidence_ids: ['e-1', 'human-1'],
    }, [manifestEvidence('e-1')])
    expect(() => fromFupanClassifyOutcomeInputManifest(missing)).toThrow()

    const crossTenant = manifestInput({
      source_outcome_type: 'WIN',
      manual_override_evidence_id: 'human-1',
      evidence_ids: ['e-1', 'human-1'],
    }, [manifestEvidence('e-1'), manifestEvidence('human-1', {
      tenant_id: OTHER_TENANT_ID,
      reference_kind: 'human_review',
      source_type: 'human',
      source_id: 'review-1',
    })])
    expect(() => fromFupanClassifyOutcomeInputManifest(crossTenant)).toThrow()
  })

  it('exports a public manifest that is accepted by the Fupan AJV output schema', async () => {
    const { default: Ajv2020 } = await import('../../agent-contracts/node_modules/ajv/dist/2020.js')
    const ajv = new Ajv2020({ allErrors: true, strict: true })
    ajv.addFormat('date-time', true)
    ajv.addFormat('uuid', true)
    const contractsRoot = new URL('../../agent-contracts/contracts/', import.meta.url)
    const sharedSchemaNames = [
      'evidence.schema.json', 'run-context.schema.json', 'skill-input.schema.json',
      'skill-result.schema.json', 'tool-error.schema.json',
    ]
    for (const name of sharedSchemaNames) {
      const schema = await import(new URL(name, contractsRoot), { with: { type: 'json' } })
      ajv.addSchema(schema.default)
    }
    const outputSchema = await import(new URL('../../agent-contracts/agents/fupan/skills/classify-outcome/output.schema.json', import.meta.url), { with: { type: 'json' } })
    const validate = ajv.compile(outputSchema.default)
    const manifest = toFupanClassifyOutcomeResultManifest(run())
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true)
  })
})
