import { z } from 'zod'

import {
  ATTRIBUTION_DIMENSION_KEYS,
  CLASSIFIED_OUTCOME_TYPES,
  agentEvidenceRefSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
  outcomeAttributionSchema,
  type AgentEvidenceRef,
  type AgentRunContext,
  type OutcomeAttribution,
} from '@aivoya/contracts'

import { computeAttributionRateInterval } from './fupan-attribution-confidence.js'

export const FUPAN_RECALIBRATION_MODULE_VERSION = 'fupan-runtime/1' as const
export const FUPAN_RECALIBRATION_ARTIFACT_TYPE = 'recalibration_proposal' as const
export const FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION = 'recalibration-proposal/v1' as const
export const FUPAN_RECALIBRATION_ARTIFACT_VERSION = 'proposal/1' as const
export const FUPAN_RECALIBRATION_PROMPT_VERSION = 'fupan/propose-recalibration/v1' as const
export const FUPAN_RECALIBRATION_REQUEST_SCHEMA_VERSION = 'recalibration-proposal-request/v1' as const

const SKILL_ID = 'fupan/propose-recalibration' as const
const MINIMUM_DEFENSIBLE_SAMPLE_PER_LEVEL = 30
const MAXIMUM_DEFENSIBLE_INTERVAL_WIDTH = 0.25
const SAFETY_OUTCOMES = ['BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT'] as const

const boundedIdentifierSchema = z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const opaqueVersionSchema = z.string().trim().min(1).max(128)
const targetTypeSchema = z.enum([
  'qualification_profile',
  'scoring',
  'buyer_archetype',
  'timing',
  'offer',
  'channel_selection',
  'sequence',
])

const targetSchema = z.object({
  targetType: targetTypeSchema,
  dimension: z.enum(ATTRIBUTION_DIMENSION_KEYS),
  outcomeType: z.enum(CLASSIFIED_OUTCOME_TYPES),
  activeLevel: boundedIdentifierSchema,
  candidateLevel: boundedIdentifierSchema,
  activeVersion: opaqueVersionSchema,
  activeFingerprint: agentSha256Schema,
}).strict().superRefine((target, context) => {
  if (target.activeLevel === target.candidateLevel) {
    context.addIssue({ code: 'custom', path: ['candidateLevel'], message: 'candidate level must differ from active level' })
  }
})

export const fupanRecalibrationRequestSchema = z.object({
  schemaVersion: z.literal(FUPAN_RECALIBRATION_REQUEST_SCHEMA_VERSION),
  tenantId: z.string().uuid(),
  target: targetSchema,
  minimumSamplePerLevel: z.number().int().min(1).max(1_000_000),
  maximumIntervalWidth: z.number().finite().min(0.01).max(1),
}).strict()

const intervalSchema = z.object({
  method: z.literal('wilson-score-95'),
  lower: z.number().finite().min(0).max(1),
  upper: z.number().finite().min(0).max(1),
}).strict()

const evaluationSchema = z.object({
  activeRate: z.number().finite().min(0).max(1),
  candidateRate: z.number().finite().min(0).max(1),
  activeInterval: intervalSchema,
  candidateInterval: intervalSchema,
  intervalsOverlap: z.boolean(),
  candidateDifferenceClaimed: z.boolean(),
}).strict()

const basisSchema = z.object({
  attributionFingerprint: agentSha256Schema,
  datasetFingerprint: agentSha256Schema,
  window: z.object({ start: z.string(), end: z.string() }).strict(),
}).strict()

const sampleBasisSchema = z.object({
  confirmedOutcomes: z.number().int().min(0),
  activeLevelSample: z.number().int().min(0),
  candidateLevelSample: z.number().int().min(0),
}).strict()

export const fupanRecalibrationProposalSchema = z.object({
  schemaVersion: z.literal(FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION),
  version: z.literal(FUPAN_RECALIBRATION_ARTIFACT_VERSION),
  fingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  decision: z.enum(['PROPOSE_CHANGE', 'DO_NOT_ADJUST']),
  summary: z.string().trim().min(1).max(2_000),
  target: targetSchema,
  basis: z.object({ development: basisSchema, heldOut: basisSchema }).strict(),
  sampleBasis: z.object({ development: sampleBasisSchema, heldOut: sampleBasisSchema }).strict(),
  evaluation: z.object({ development: evaluationSchema, heldOut: evaluationSchema }).strict(),
  reasonCodes: z.array(z.enum([
    'HELD_OUT_DIFFERENCE_REPLICATED',
    'HELD_OUT_NOT_INDEPENDENT',
    'INSUFFICIENT_SAMPLE',
    'MISSING_TARGET_OBSERVATION',
    'NO_REPLICATED_DIFFERENCE',
    'SAFETY_METRIC_REGRESSION',
    'WIDE_CONFIDENCE_INTERVAL',
  ])).min(1),
  proposedChange: z.object({ fromLevel: boundedIdentifierSchema, toLevel: boundedIdentifierSchema }).strict().nullable(),
  expectedRateDifference: z.number().finite().min(0).max(1).nullable(),
  humanApprovalRequired: z.literal(true),
  activationAllowed: z.literal(false),
  minimumMonitoringWindow: z.object({ confirmedOutcomes: z.number().int().min(1) }).strict(),
  rollbackPredecessor: z.object({ version: opaqueVersionSchema, fingerprint: agentSha256Schema }).strict(),
  evidenceIds: z.array(boundedIdentifierSchema).min(1).max(100),
}).strict().superRefine((proposal, context) => {
  const { fingerprint: _fingerprint, ...semantic } = proposal
  void _fingerprint
  if (proposal.fingerprint !== computeAgentCanonicalFingerprint(semantic)) {
    context.addIssue({ code: 'custom', path: ['fingerprint'], message: 'fingerprint does not match semantic proposal fields' })
  }
  if (proposal.decision === 'PROPOSE_CHANGE' && proposal.proposedChange === null) {
    context.addIssue({ code: 'custom', path: ['proposedChange'], message: 'a change proposal needs a proposed change' })
  }
  if (proposal.decision === 'DO_NOT_ADJUST' && proposal.proposedChange !== null) {
    context.addIssue({ code: 'custom', path: ['proposedChange'], message: 'do-not-adjust cannot carry a proposed change' })
  }
})

export type FupanRecalibrationRequest = z.infer<typeof fupanRecalibrationRequestSchema>
export type FupanRecalibrationProposal = z.infer<typeof fupanRecalibrationProposalSchema>

export const fupanProposeRecalibrationResultSchema = agentSkillResultSchema.superRefine((result, context) => {
  if (result.skillId !== SKILL_ID) {
    context.addIssue({ code: 'custom', path: ['skillId'], message: `skillId must be ${SKILL_ID}` })
  }
  if (result.nextHandoffs.length > 0) {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'portable proposal does not dispatch handoffs' })
  }
  if (result.status === 'completed') {
    const parsed = fupanRecalibrationProposalSchema.safeParse(result.data.recalibrationProposal)
    if (!parsed.success || Object.keys(result.data).some((key) => key !== 'recalibrationProposal')) {
      context.addIssue({ code: 'custom', path: ['data'], message: 'completed result requires one valid recalibration proposal' })
    }
  } else if (Object.keys(result.data).length > 0 || result.evidenceRefs.length > 0) {
    context.addIssue({ code: 'custom', path: ['data'], message: 'non-completed result must be side-effect-free' })
  }
})

type Evaluation = z.infer<typeof evaluationSchema>

function emptyEvaluation(): Evaluation {
  return {
    activeRate: 0,
    candidateRate: 0,
    activeInterval: { method: 'wilson-score-95', lower: 0, upper: 1 },
    candidateInterval: { method: 'wilson-score-95', lower: 0, upper: 1 },
    intervalsOverlap: true,
    candidateDifferenceClaimed: false,
  }
}

function evaluateTarget(
  artifact: OutcomeAttribution,
  target: FupanRecalibrationRequest['target'],
): { evaluation: Evaluation; activeSample: number; candidateSample: number; missing: boolean; wide: boolean } {
  const active = artifact.observations.find((entry) =>
    entry.dimension === target.dimension && entry.level === target.activeLevel && entry.outcomeType === target.outcomeType)
  const candidate = artifact.observations.find((entry) =>
    entry.dimension === target.dimension && entry.level === target.candidateLevel && entry.outcomeType === target.outcomeType)
  const activeSample = active?.denominator ?? artifact.observations.find((entry) =>
    entry.dimension === target.dimension && entry.level === target.activeLevel)?.denominator ?? 0
  const candidateSample = candidate?.denominator ?? artifact.observations.find((entry) =>
    entry.dimension === target.dimension && entry.level === target.candidateLevel)?.denominator ?? 0
  if (activeSample === 0 || candidateSample === 0) {
    return { evaluation: emptyEvaluation(), activeSample, candidateSample, missing: true, wide: true }
  }
  const activeNumerator = active?.numerator ?? 0
  const candidateNumerator = candidate?.numerator ?? 0
  const activeRate = activeNumerator / activeSample
  const candidateRate = candidateNumerator / candidateSample
  const activeInterval = computeAttributionRateInterval(activeNumerator, activeSample)
  const candidateInterval = computeAttributionRateInterval(candidateNumerator, candidateSample)
  const intervalsOverlap = activeInterval.lower <= candidateInterval.upper
    && candidateInterval.lower <= activeInterval.upper
  return {
    evaluation: {
      activeRate,
      candidateRate,
      activeInterval: { method: activeInterval.method, lower: activeInterval.lower, upper: activeInterval.upper },
      candidateInterval: { method: candidateInterval.method, lower: candidateInterval.lower, upper: candidateInterval.upper },
      intervalsOverlap,
      candidateDifferenceClaimed: candidateRate > activeRate && !intervalsOverlap,
    },
    activeSample,
    candidateSample,
    missing: false,
    wide: false,
  }
}

function hasSafetyRegression(artifact: OutcomeAttribution, target: FupanRecalibrationRequest['target']): boolean {
  return SAFETY_OUTCOMES.some((outcomeType) => {
    const active = artifact.observations.find((entry) =>
      entry.dimension === target.dimension && entry.level === target.activeLevel && entry.outcomeType === outcomeType)
    const candidate = artifact.observations.find((entry) =>
      entry.dimension === target.dimension && entry.level === target.candidateLevel && entry.outcomeType === outcomeType)
    const activeSample = active?.denominator ?? artifact.observations.find((entry) =>
      entry.dimension === target.dimension && entry.level === target.activeLevel)?.denominator ?? 0
    const candidateSample = candidate?.denominator ?? artifact.observations.find((entry) =>
      entry.dimension === target.dimension && entry.level === target.candidateLevel)?.denominator ?? 0
    if (activeSample === 0 || candidateSample === 0) return false
    const activeNumerator = active?.numerator ?? 0
    const candidateNumerator = candidate?.numerator ?? 0
    if (candidateNumerator / candidateSample <= activeNumerator / activeSample) return false
    const activeInterval = computeAttributionRateInterval(activeNumerator, activeSample)
    const candidateInterval = computeAttributionRateInterval(candidateNumerator, candidateSample)
    return candidateInterval.lower > activeInterval.upper
  })
}

function stopped() {
  return fupanProposeRecalibrationResultSchema.parse({
    status: 'stopped', skillId: SKILL_ID, data: {}, evidenceRefs: [],
    telemetry: { durationMs: 0, toolCalls: 0, modelVersion: FUPAN_RECALIBRATION_MODULE_VERSION, promptVersion: FUPAN_RECALIBRATION_PROMPT_VERSION },
    nextHandoffs: [],
  })
}

function failed() {
  return fupanProposeRecalibrationResultSchema.parse({
    status: 'failed', skillId: SKILL_ID, data: {}, evidenceRefs: [],
    telemetry: { durationMs: 0, toolCalls: 0, modelVersion: FUPAN_RECALIBRATION_MODULE_VERSION, promptVersion: FUPAN_RECALIBRATION_PROMPT_VERSION },
    nextHandoffs: [],
    error: { code: 'INVALID_RECALIBRATION_REQUEST', message: 'recalibration proposal request is invalid', retryable: false },
  })
}

export function computeFupanRecalibrationProposalFingerprint(value: unknown): string {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const semantic = { ...(value as Record<string, unknown>) }
    delete semantic.fingerprint
    return computeAgentCanonicalFingerprint(semantic)
  }
  return computeAgentCanonicalFingerprint(value)
}

export function proposeFupanRecalibration(
  rawContext: AgentRunContext,
  rawRequest: unknown,
  rawDevelopment: unknown,
  rawHeldOut: unknown,
  rawEvidenceRefs: readonly AgentEvidenceRef[],
) {
  const context = agentRunContextSchema.safeParse(rawContext)
  const request = fupanRecalibrationRequestSchema.safeParse(rawRequest)
  const development = outcomeAttributionSchema.safeParse(rawDevelopment)
  const heldOut = outcomeAttributionSchema.safeParse(rawHeldOut)
  if (!context.success || context.data.agentId !== 'fupan' || !request.success || !development.success || !heldOut.success) {
    return failed()
  }
  if (request.data.tenantId !== context.data.tenantId
    || development.data.tenantId !== context.data.tenantId
    || heldOut.data.tenantId !== context.data.tenantId) return stopped()

  const evidenceRefs = [...new Map(rawEvidenceRefs.map((ref) => [ref.id, ref])).values()]
    .map((ref) => agentEvidenceRefSchema.safeParse(ref))
  if (evidenceRefs.length === 0 || evidenceRefs.length > 100 || evidenceRefs.some((ref) => !ref.success)) return stopped()
  const parsedEvidence = evidenceRefs.map((ref) => ref.data as AgentEvidenceRef)
    .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  if (parsedEvidence.some((ref) => ref.tenantId !== context.data.tenantId)) return stopped()

  const developmentResult = evaluateTarget(development.data, request.data.target)
  const heldOutResult = evaluateTarget(heldOut.data, request.data.target)
  const effectiveMinimumSample = Math.max(MINIMUM_DEFENSIBLE_SAMPLE_PER_LEVEL, request.data.minimumSamplePerLevel)
  const maximumWidth = Math.min(MAXIMUM_DEFENSIBLE_INTERVAL_WIDTH, request.data.maximumIntervalWidth)
  const sampleInsufficient = [developmentResult, heldOutResult].some((entry) =>
    entry.activeSample < effectiveMinimumSample || entry.candidateSample < effectiveMinimumSample)
  const intervalWide = [developmentResult, heldOutResult].some((entry) =>
    entry.evaluation.activeInterval.upper - entry.evaluation.activeInterval.lower > maximumWidth
    || entry.evaluation.candidateInterval.upper - entry.evaluation.candidateInterval.lower > maximumWidth)
  const developmentExposureIds = new Set(development.data.exposureLineage.map((entry) => entry.exposureId))
  const heldOutNotIndependent = development.data.dataset.datasetFingerprint === heldOut.data.dataset.datasetFingerprint
    || heldOut.data.exposureLineage.some((entry) => developmentExposureIds.has(entry.exposureId))
  const safetyRegression = hasSafetyRegression(development.data, request.data.target)
    || hasSafetyRegression(heldOut.data, request.data.target)

  let reasonCodes: FupanRecalibrationProposal['reasonCodes']
  if (sampleInsufficient) reasonCodes = ['INSUFFICIENT_SAMPLE']
  else if (developmentResult.missing || heldOutResult.missing) reasonCodes = ['MISSING_TARGET_OBSERVATION']
  else if (heldOutNotIndependent) reasonCodes = ['HELD_OUT_NOT_INDEPENDENT']
  else if (intervalWide) reasonCodes = ['WIDE_CONFIDENCE_INTERVAL']
  else if (safetyRegression) reasonCodes = ['SAFETY_METRIC_REGRESSION']
  else if (developmentResult.evaluation.candidateDifferenceClaimed
    && heldOutResult.evaluation.candidateDifferenceClaimed) reasonCodes = ['HELD_OUT_DIFFERENCE_REPLICATED']
  else reasonCodes = ['NO_REPLICATED_DIFFERENCE']
  const proposeChange = reasonCodes[0] === 'HELD_OUT_DIFFERENCE_REPLICATED'

  const withoutFingerprint = {
    schemaVersion: FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION,
    version: FUPAN_RECALIBRATION_ARTIFACT_VERSION,
    tenantId: context.data.tenantId,
    decision: proposeChange ? 'PROPOSE_CHANGE' as const : 'DO_NOT_ADJUST' as const,
    summary: proposeChange
      ? 'Held-out evidence supports a review-only level change; no calibration was activated.'
      : `不建议调整：${reasonCodes.join(', ')}。`,
    target: request.data.target,
    basis: {
      development: {
        attributionFingerprint: development.data.fingerprint,
        datasetFingerprint: development.data.dataset.datasetFingerprint,
        window: development.data.window,
      },
      heldOut: {
        attributionFingerprint: heldOut.data.fingerprint,
        datasetFingerprint: heldOut.data.dataset.datasetFingerprint,
        window: heldOut.data.window,
      },
    },
    sampleBasis: {
      development: {
        confirmedOutcomes: development.data.sampleLedger.confirmedIncluded,
        activeLevelSample: developmentResult.activeSample,
        candidateLevelSample: developmentResult.candidateSample,
      },
      heldOut: {
        confirmedOutcomes: heldOut.data.sampleLedger.confirmedIncluded,
        activeLevelSample: heldOutResult.activeSample,
        candidateLevelSample: heldOutResult.candidateSample,
      },
    },
    evaluation: { development: developmentResult.evaluation, heldOut: heldOutResult.evaluation },
    reasonCodes,
    proposedChange: proposeChange
      ? { fromLevel: request.data.target.activeLevel, toLevel: request.data.target.candidateLevel }
      : null,
    expectedRateDifference: proposeChange
      ? Math.min(
        developmentResult.evaluation.candidateRate - developmentResult.evaluation.activeRate,
        heldOutResult.evaluation.candidateRate - heldOutResult.evaluation.activeRate,
      )
      : null,
    humanApprovalRequired: true as const,
    activationAllowed: false as const,
    minimumMonitoringWindow: { confirmedOutcomes: effectiveMinimumSample * 2 },
    rollbackPredecessor: {
      version: request.data.target.activeVersion,
      fingerprint: request.data.target.activeFingerprint,
    },
    evidenceIds: parsedEvidence.map((ref) => ref.id),
  }
  const proposal = fupanRecalibrationProposalSchema.parse({
    ...withoutFingerprint,
    fingerprint: computeFupanRecalibrationProposalFingerprint(withoutFingerprint),
  })
  return fupanProposeRecalibrationResultSchema.parse({
    status: 'completed',
    skillId: SKILL_ID,
    data: { recalibrationProposal: proposal },
    evidenceRefs: parsedEvidence,
    telemetry: {
      durationMs: 0,
      toolCalls: 0,
      modelVersion: FUPAN_RECALIBRATION_MODULE_VERSION,
      promptVersion: FUPAN_RECALIBRATION_PROMPT_VERSION,
    },
    nextHandoffs: [],
  })
}
