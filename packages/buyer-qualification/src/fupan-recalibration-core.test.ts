import { describe, expect, it } from 'vitest'

import {
  computeAttributionPolicyFingerprint,
  computeClassifiedOutcomeFingerprint,
  outcomeAttributionRequestSchema,
  type AgentEvidenceRef,
  type AgentRunContext,
  type OutcomeAttribution,
  type OutcomeAttributionRequest,
} from '@aivoya/contracts'

import { attributeFupanOutcomes } from './fupan-attribution-core.js'
import {
  FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION,
  FUPAN_RECALIBRATION_MODULE_VERSION,
  FUPAN_RECALIBRATION_PROMPT_VERSION,
  proposeFupanRecalibration,
} from './fupan-recalibration-core.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const LEAD_ID = '22222222-2222-4222-8222-222222222222'
const CONTACT_ID = '33333333-3333-4333-8333-333333333333'
const HASH_B = 'b'.repeat(64)
const EVALUATED_AT = '2026-08-13T10:00:00.000Z'

function context(): AgentRunContext {
  return {
    tenantId: TENANT_ID,
    actorId: LEAD_ID,
    agentId: 'fupan',
    agentRunId: '33333333-3333-4333-8333-333333333333',
    skillRunId: '44444444-4444-4444-8444-444444444444',
    productProfileVersion: 'profile/1',
    productProfileFingerprint: HASH_B,
    idempotencyKey: 'fupan-recalibration-core-1',
    asOf: EVALUATED_AT,
  }
}

function fingerprint(seed: number): string {
  return seed.toString(16).padStart(64, '0')
}

function evidence(id: string, sourceId: string): AgentEvidenceRef {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'interaction_event',
    sourceType: 'interaction_event',
    sourceId,
    claim: 'Synthetic attributed outcome evidence.',
    capturedAt: '2026-08-12T10:00:00.000Z',
    confidence: 1,
  }
}

function attribution(split: 'development' | 'held-out', perLevel: number, candidateWins: number, activeWins: number) {
  const refs: AgentEvidenceRef[] = []
  const exposures = Array.from({ length: perLevel * 2 }, (_, index) => {
    const candidate = index < perLevel
    const ordinal = split === 'development' ? index + 1 : index + 10_001
    const eventId = `event-${split}-${ordinal}`
    const evidenceId = `evidence-${split}-${ordinal}`
    const won = candidate ? index < candidateWins : index - perLevel < activeWins
    const outcomeType = won ? 'POSITIVE_REPLY' : 'NO_RESPONSE'
    const channel = candidate ? 'linkedin' : 'email'
    const canonicalBase = {
      schemaVersion: 'classified-outcome/v1' as const,
      version: 'outcome/1',
      tenantId: TENANT_ID,
      sourceEventId: eventId,
      sourceEventFingerprint: fingerprint(ordinal),
      leadId: LEAD_ID,
      contactId: CONTACT_ID,
      channel,
      sourceOutcomeType: won ? 'REPLIED' : outcomeType,
      outcomeType,
      intentSignal: won ? 'POSITIVE' as const : 'NOT_APPLICABLE' as const,
      language: 'und',
      stopSequenceSignal: 'UNKNOWN' as const,
      confidence: 1,
      observedAt: '2026-08-12T09:00:00.000Z',
      evidenceIds: [evidenceId],
      reviewRequired: false,
      reviewReasonCodes: [],
    }
    const classifiedOutcome = {
      ...canonicalBase,
      fingerprint: computeClassifiedOutcomeFingerprint(canonicalBase),
    }
    const ref = evidence(evidenceId, eventId)
    refs.push(ref)
    return {
      exposureId: `exposure-${split}-${ordinal}`,
      leadId: LEAD_ID,
      contactId: CONTACT_ID,
      exposedAt: '2026-08-11T09:00:00.000Z',
      outcomes: [{
        classifiedOutcome,
        schemaVersion: 'classified-outcome/v1',
        version: classifiedOutcome.version,
        fingerprint: classifiedOutcome.fingerprint,
        outcomeType,
        observedAt: classifiedOutcome.observedAt,
        reviewResolution: 'NOT_REQUIRED',
      }],
      dimensions: {
        productProfile: { value: 'profile-a', version: 'profile/1', fingerprint: HASH_B },
        buyerSegment: { value: 'segment-a', version: 'segment/1', fingerprint: HASH_B },
        scoreBand: { value: 'score-high', version: 'score/1', fingerprint: HASH_B },
        evidenceQualityBand: { value: 'evidence-high', version: 'evidence/1', fingerprint: HASH_B },
        offer: { value: 'offer-a', version: 'offer/1', fingerprint: HASH_B },
        contentVariant: { value: 'content-a', version: 'content/1', fingerprint: HASH_B },
        sequenceStep: { value: 'step-1', version: 'sequence/1', fingerprint: HASH_B },
        channel: { value: channel, version: 'channel/1', fingerprint: HASH_B },
        scheduleBucket: { value: 'weekday-am', version: 'schedule/1', fingerprint: HASH_B },
      },
      approval: { id: `approval-${ordinal}`, version: 'approval/1', fingerprint: HASH_B },
      send: { id: `send-${ordinal}`, version: 'send/1', fingerprint: HASH_B },
      evidenceIds: [evidenceId],
      evidenceRefs: [ref],
    }
  })
  const policyBase = {
    version: 'policy/1',
    minimumConfirmedSample: 2,
    requiredDimensions: ['channel'] as const,
    uncertaintyMethod: 'DESCRIPTIVE_REASON_CODES' as const,
  }
  const request: OutcomeAttributionRequest = {
    schemaVersion: 'outcome-attribution-request/v1',
    tenantId: TENANT_ID,
    evaluatedAt: EVALUATED_AT,
    window: { start: '2026-08-01T00:00:00.000Z', end: '2026-08-13T00:00:00.000Z' },
    datasetKind: 'SYNTHETIC_CONFORMANCE',
    policy: { ...policyBase, fingerprint: computeAttributionPolicyFingerprint(policyBase) },
    exposures,
  }
  expect(outcomeAttributionRequestSchema.safeParse(request)).toEqual(expect.objectContaining({ success: true }))
  const result = attributeFupanOutcomes(context(), request, refs)
  expect(result.status).toBe('completed')
  return { artifact: result.data.outcomeAttribution as OutcomeAttribution, refs }
}

function request() {
  return {
    schemaVersion: 'recalibration-proposal-request/v1',
    tenantId: TENANT_ID,
    target: {
      targetType: 'channel_selection',
      dimension: 'channel',
      outcomeType: 'POSITIVE_REPLY',
      activeLevel: 'email',
      candidateLevel: 'linkedin',
      activeVersion: 'channel-policy/7',
      activeFingerprint: 'c'.repeat(64),
    },
    minimumSamplePerLevel: 30,
    maximumIntervalWidth: 0.25,
  } as const
}

describe('fupan propose-recalibration pure core', () => {
  it('returns an explicit do-not-adjust decision with sample basis when evidence is insufficient', () => {
    const development = attribution('development', 2, 2, 0)
    const heldOut = attribution('held-out', 2, 2, 0)
    const result = proposeFupanRecalibration(
      context(),
      request(),
      development.artifact,
      heldOut.artifact,
      [...development.refs, ...heldOut.refs],
    )
    expect(result.status).toBe('completed')
    expect(result.skillId).toBe('fupan/propose-recalibration')
    expect(result.telemetry).toEqual({
      durationMs: 0,
      toolCalls: 0,
      modelVersion: FUPAN_RECALIBRATION_MODULE_VERSION,
      promptVersion: FUPAN_RECALIBRATION_PROMPT_VERSION,
    })
    const proposal = result.data.recalibrationProposal
    expect(proposal).toMatchObject({
      schemaVersion: FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION,
      decision: 'DO_NOT_ADJUST',
      humanApprovalRequired: true,
      activationAllowed: false,
      reasonCodes: ['INSUFFICIENT_SAMPLE'],
      sampleBasis: {
        development: { confirmedOutcomes: 4, activeLevelSample: 2, candidateLevelSample: 2 },
        heldOut: { confirmedOutcomes: 4, activeLevelSample: 2, candidateLevelSample: 2 },
      },
      proposedChange: null,
    })
    expect(proposal).toHaveProperty('basis.development.attributionFingerprint', development.artifact.fingerprint)
    expect(proposal).toHaveProperty('basis.heldOut.attributionFingerprint', heldOut.artifact.fingerprint)
  })

  it('only proposes the smallest level change after a separated result repeats on held-out data', () => {
    const development = attribution('development', 50, 45, 5)
    const heldOut = attribution('held-out', 50, 43, 7)
    const result = proposeFupanRecalibration(
      context(), request(), development.artifact, heldOut.artifact,
      [...development.refs.slice(0, 50), ...heldOut.refs.slice(0, 50)],
    )
    const proposal = result.data.recalibrationProposal
    expect(result.status).toBe('completed')
    expect(proposal).toMatchObject({
      decision: 'PROPOSE_CHANGE',
      humanApprovalRequired: true,
      activationAllowed: false,
      reasonCodes: ['HELD_OUT_DIFFERENCE_REPLICATED'],
      proposedChange: { fromLevel: 'email', toLevel: 'linkedin' },
      rollbackPredecessor: { version: 'channel-policy/7', fingerprint: 'c'.repeat(64) },
    })
  })

  it('does not turn a wide small-sample interval into a weak suggestion and mutates no input state', () => {
    const development = attribution('development', 2, 2, 0)
    const heldOut = attribution('held-out', 2, 2, 0)
    const requestValue = { ...request(), minimumSamplePerLevel: 1 }
    const before = structuredClone({ requestValue, development: development.artifact, heldOut: heldOut.artifact })
    const result = proposeFupanRecalibration(
      context(), requestValue, development.artifact, heldOut.artifact,
      [...development.refs, ...heldOut.refs],
    )
    expect(result.data.recalibrationProposal).toMatchObject({
      decision: 'DO_NOT_ADJUST',
      proposedChange: null,
    })
    expect({ requestValue, development: development.artifact, heldOut: heldOut.artifact }).toEqual(before)
  })
})
