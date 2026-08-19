import { isDeepStrictEqual } from 'node:util'

import { ZodError, z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentStableStringify,
  computeAgentCanonicalFingerprint,
  sanitizeAgentErrorMessage,
  zhiyinBuyerQualificationArtifactSchema,
  zhiyinCanonicalUtcMillisecondsSchema,
  zhiyinValueHypothesisInputSchema,
  zhiyinValueHypothesisResultSchema,
  zhiyinValueHypothesisArtifactSchema,
  zhiyinValueHypothesisReviewArtifactSchema,
  ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
  ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION,
  type AgentEvidenceRef,
  type ZhiyinBuyerQualificationArtifact,
  type ZhiyinValueHypothesisInput,
  type ZhiyinValueHypothesisResult,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  QualificationV21InputError,
  evaluateQualificationV21,
} from './qualification-v2-1.js'
import {
  OpportunityValueError,
  resolveOpportunityValueRanges,
  type OpportunityValueAssertion,
  type OpportunityValueEvidence,
} from './opportunity-value.js'

export const ZHIYIN_VALUE_HYPOTHESIS_CORE_VERSION = ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION,
  promptVersion: 'none/1',
} as const

const UNKNOWN_TENANT_ID = '00000000-0000-0000-0000-000000000000'

export class ZhiyinValueHypothesisCoreError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}:${message}`)
    this.name = 'ZhiyinValueHypothesisCoreError'
  }
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16CodeUnits)
}

function safeTenantId(rawInput: unknown): string {
  const parsed = z.looseObject({ context: z.looseObject({ tenantId: z.string().uuid() }) }).safeParse(rawInput)
  return parsed.success ? parsed.data.context.tenantId : UNKNOWN_TENANT_ID
}

function telemetry() {
  return { ...DETERMINISTIC_TELEMETRY }
}

function failedExecution(
  tenantId: string,
  reasonCode: string,
  message: string,
  summary: string,
): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId,
    result: {
      status: 'failed',
      skillId: ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
      data: { reasonCode, summary },
      evidenceRefs: [],
      telemetry: telemetry(),
      nextHandoffs: [],
      error: {
        code: reasonCode,
        message: sanitizeAgentErrorMessage(message).slice(0, 2_000),
        retryable: false,
      },
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function stoppedExecution(tenantId: string, reasonCode: string, summary: string): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId,
    result: {
      status: 'stopped',
      skillId: ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
      data: { reasonCode, summary },
      evidenceRefs: [],
      telemetry: telemetry(),
      nextHandoffs: [],
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function sortedEvidenceRefs(refs: readonly AgentEvidenceRef[]): AgentEvidenceRef[] {
  const byId = new Map<string, AgentEvidenceRef>()
  for (const raw of refs) {
    const ref = agentEvidenceRefSchema.parse(raw)
    const existing = byId.get(ref.id)
    if (existing && !isDeepStrictEqual(existing, ref)) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_IDENTITY_CONFLICT', 'evidence identity differs for the same id')
    }
    byId.set(ref.id, ref)
  }
  return [...byId.values()].sort((left, right) => compareUtf16CodeUnits(left.id, right.id))
}

function assertNoFutureEvidence(refs: readonly AgentEvidenceRef[], asOf: string): void {
  const cutoff = Date.parse(asOf)
  for (const ref of refs) {
    if (Date.parse(ref.capturedAt) > cutoff || (ref.observedAt && Date.parse(ref.observedAt) > cutoff)) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_FUTURE_EVIDENCE', 'evidence is newer than the caller as-of')
    }
  }
}

function assertInputEvidenceClosure(
  input: ZhiyinValueHypothesisInput,
  qualificationArtifact: ZhiyinBuyerQualificationArtifact,
  refs: readonly AgentEvidenceRef[],
): AgentEvidenceRef[] {
  const sorted = sortedEvidenceRefs(refs)
  const declaredFullRefs = sortedEvidenceRefs(input.evidenceRefs)
  if (declaredFullRefs.length !== sorted.length
    || declaredFullRefs.some((ref, index) => !isDeepStrictEqual(ref, sorted[index]))) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_BYTE_MISMATCH', 'provided full evidence refs must byte-match the input evidence refs')
  }
  const declaredInputIds = input.evidenceRefs.map(({ id }) => id)
  if (declaredInputIds.some((id, index) => index > 0 && compareUtf16CodeUnits(declaredInputIds[index - 1]!, id) >= 0)) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_ORDER', 'input evidence refs must be strictly sorted by UTF-16 code units')
  }
  const expectedQualificationIds = uniqueSorted(qualificationArtifact.evidenceIds)
  const declaredQualificationIds = uniqueSorted(input.data.qualificationEvidenceIds)
  if (agentStableStringify(expectedQualificationIds) !== agentStableStringify(declaredQualificationIds)) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_QUALIFICATION_EVIDENCE_CLOSURE', 'qualification evidence closure differs from the input declaration')
  }

  const valueEvidence = input.data.opportunityValue.evidence
  const valueEvidenceIds = uniqueSorted(valueEvidence.map(({ id }) => id))
  if (valueEvidenceIds.length !== valueEvidence.length) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_CLOSURE', 'opportunity evidence ids must be unique')
  }
  if (valueEvidence.some((entry, index) => index > 0 && compareUtf16CodeUnits(valueEvidence[index - 1]!.id, entry.id) >= 0)) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_ORDER', 'opportunity evidence must be strictly sorted by UTF-16 code units')
  }
  const usedValueEvidenceIds = new Set<string>([
    ...input.data.opportunityValue.assertions.ANNUAL_CATEGORY_DEMAND.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...input.data.opportunityValue.assertions.PROBABLE_ORDER_SIZE.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...input.data.opportunityValue.assertions.REPEAT_PURCHASE_FREQUENCY.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...input.data.opportunityValue.assertions.SELLER_ADDRESSABLE_SHARE.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...input.data.hypothesis.evidenceIds,
    ...input.data.buyerNeed.evidenceIds,
    ...input.data.sellerCapability.evidenceIds,
    ...input.data.outcome.evidenceIds,
    ...input.data.approvedProof.evidenceIds,
    ...input.data.approvedProof.approvalEvidenceIds,
    ...input.data.approvedCta.evidenceIds,
    ...input.data.approvedCta.approvalEvidenceIds,
    ...input.data.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
  if (valueEvidenceIds.some((id) => !usedValueEvidenceIds.has(id))
    || [...usedValueEvidenceIds].some((id) => !valueEvidenceIds.includes(id))) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_CLOSURE', 'opportunity evidence contains an unused record')
  }
  const valueRefs = new Map(sorted.map((ref) => [ref.id, ref]))
  for (const entry of valueEvidence) {
    const ref = valueRefs.get(entry.id)
    if (!ref || ref.tenantId !== input.context.tenantId || ref.confidence !== entry.confidence) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_CLOSURE', 'opportunity evidence does not match its full evidence reference')
    }
    const expectedObservedAt = ref.observedAt ?? ref.capturedAt
    if (entry.observedAt !== expectedObservedAt || entry.expiresAt !== ref.expiresAt) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_CLOSURE', 'opportunity evidence timestamps do not match the full evidence reference')
    }
  }

  const declaredIds = uniqueSorted(sorted.map(({ id }) => id))
  const citedIds = new Set<string>([
    ...declaredQualificationIds,
    ...valueEvidenceIds,
    ...input.data.hypothesis.evidenceIds,
    ...input.data.buyerNeed.evidenceIds,
    ...input.data.sellerCapability.evidenceIds,
    ...input.data.outcome.evidenceIds,
    ...input.data.approvedProof.evidenceIds,
    ...input.data.approvedProof.approvalEvidenceIds,
    ...input.data.approvedCta.evidenceIds,
    ...input.data.approvedCta.approvalEvidenceIds,
    ...input.data.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
  if (declaredIds.length !== citedIds.size || declaredIds.some((id) => !citedIds.has(id))) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_CLOSURE', 'input evidence contains missing, extra, or unused ids')
  }
  if (sorted.some((ref) => ref.tenantId !== input.context.tenantId)) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_CROSS_TENANT_EVIDENCE', 'evidence belongs to another tenant')
  }
  assertNoFutureEvidence(sorted, input.context.asOf)
  return sorted
}

function assertQualificationBinding(
  input: ZhiyinValueHypothesisInput,
  artifact: ZhiyinBuyerQualificationArtifact,
): void {
  const ref = input.data.qualificationArtifact
  const identityFields = ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId'] as const
  for (const field of identityFields) {
    if (ref[field] !== artifact[field]) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_QUALIFICATION_BINDING', 'qualification artifact identity does not match its declared reference')
    }
  }
  if (!zhiyinCanonicalUtcMillisecondsSchema.safeParse(artifact.canonicalInput.evaluatedAt).success
    || input.context.asOf !== artifact.canonicalInput.evaluatedAt) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_OUTER_SCOPE_MISMATCH', 'value context as-of must raw-match the qualification evaluatedAt in canonical UTC millisecond text')
  }
  if (input.context.tenantId !== artifact.tenantId
    || input.context.productProfileVersion !== artifact.canonicalInput.productQualificationProfileVersion
    || input.context.productProfileFingerprint !== artifact.canonicalInput.productQualificationProfileFingerprint
    || artifact.canonicalInput.tenantId !== input.context.tenantId
    || artifact.entityId !== artifact.canonicalInput.companyId) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_OUTER_SCOPE_MISMATCH', 'outer tenant, as-of, or profile is not the qualification authority')
  }
}

function replayQualification(artifact: ZhiyinBuyerQualificationArtifact): void {
  let replayed
  try {
    replayed = evaluateQualificationV21(artifact.canonicalInput)
  } catch (error) {
    if (error instanceof QualificationV21InputError) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_QUALIFICATION_REPLAY_INVALID', error.message)
    }
    throw error
  }
  if (!isDeepStrictEqual(replayed, artifact.result)) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_QUALIFICATION_REPLAY_DRIFT', 'qualification V2.1 replay differs from the immutable artifact')
  }
}

function valueEvidenceInput(input: ZhiyinValueHypothesisInput): OpportunityValueEvidence[] {
  return input.data.opportunityValue.evidence.map((entry) => ({
    id: entry.id,
    tenantId: entry.tenantId,
    structured: entry.structured,
    confidence: entry.confidence,
    observedAt: entry.observedAt,
    ...(entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
  }))
}

function valueAssertionsInput(input: ZhiyinValueHypothesisInput): Partial<Record<'ANNUAL_CATEGORY_DEMAND' | 'PROBABLE_ORDER_SIZE' | 'REPEAT_PURCHASE_FREQUENCY' | 'SELLER_ADDRESSABLE_SHARE', OpportunityValueAssertion[]>> {
  const result: Partial<Record<'ANNUAL_CATEGORY_DEMAND' | 'PROBABLE_ORDER_SIZE' | 'REPEAT_PURCHASE_FREQUENCY' | 'SELLER_ADDRESSABLE_SHARE', OpportunityValueAssertion[]>> = {}
  for (const metric of ['ANNUAL_CATEGORY_DEMAND', 'PROBABLE_ORDER_SIZE', 'REPEAT_PURCHASE_FREQUENCY', 'SELLER_ADDRESSABLE_SHARE'] as const) {
    result[metric] = input.data.opportunityValue.assertions[metric].map((entry) => ({
      state: entry.state,
      ...(entry.basis !== undefined ? { basis: entry.basis } : {}),
      ...(entry.lowerBound !== undefined ? { lowerBound: entry.lowerBound } : {}),
      ...(entry.upperBound !== undefined ? { upperBound: entry.upperBound } : {}),
      evidenceRefs: [...entry.evidenceRefs],
      reason: entry.reason,
      ...(entry.derivation !== undefined
        ? {
          derivation: {
            ruleId: entry.derivation.ruleId,
            inputEvidenceRefs: [...entry.derivation.inputEvidenceRefs],
          },
        }
        : {}),
    }))
  }
  return result
}

function collectValueEvidenceIds(input: ZhiyinValueHypothesisInput, result: ReturnType<typeof resolveOpportunityValueRanges>): string[] {
  return uniqueSorted([
    ...input.data.qualificationEvidenceIds,
    ...input.data.opportunityValue.evidence.map(({ id }) => id),
    ...result.ranges.annualCategoryDemand.evidenceRefs,
    ...result.ranges.probableOrderSize.evidenceRefs,
    ...result.ranges.repeatPurchaseFrequency.evidenceRefs,
    ...result.ranges.sellerAddressableShare.evidenceRefs,
    ...input.data.hypothesis.evidenceIds,
    ...input.data.buyerNeed.evidenceIds,
    ...input.data.sellerCapability.evidenceIds,
    ...input.data.outcome.evidenceIds,
    ...input.data.approvedProof.evidenceIds,
    ...input.data.approvedProof.approvalEvidenceIds,
    ...input.data.approvedCta.evidenceIds,
    ...input.data.approvedCta.approvalEvidenceIds,
    ...input.data.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
}

function hasStaleEvidence(input: ZhiyinValueHypothesisInput, refs: readonly AgentEvidenceRef[]): boolean {
  const asOf = Date.parse(input.context.asOf)
  const relevantIds = new Set<string>([
    ...input.data.hypothesis.evidenceIds,
    ...input.data.buyerNeed.evidenceIds,
    ...input.data.sellerCapability.evidenceIds,
    ...input.data.outcome.evidenceIds,
    ...input.data.approvedProof.evidenceIds,
    ...input.data.approvedProof.approvalEvidenceIds,
    ...input.data.approvedCta.evidenceIds,
    ...input.data.approvedCta.approvalEvidenceIds,
    ...input.data.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
  return refs.some((ref) => relevantIds.has(ref.id) && ref.expiresAt !== undefined && Date.parse(ref.expiresAt) <= asOf)
}

function reviewReasons(
  artifact: ZhiyinBuyerQualificationArtifact,
  opportunityValue: ReturnType<typeof resolveOpportunityValueRanges>,
  staleEvidence: boolean,
  hypothesisIsUncertain: boolean,
): string[] {
  const reasons: string[] = []
  if (artifact.result.decision === 'NEEDS_ENRICHMENT') reasons.push('qualification_requires_enrichment')
  for (const range of [
    opportunityValue.ranges.annualCategoryDemand,
    opportunityValue.ranges.probableOrderSize,
    opportunityValue.ranges.repeatPurchaseFrequency,
    opportunityValue.ranges.sellerAddressableShare,
  ]) {
    if (range.state === 'UNKNOWN' || range.state === 'CONTRADICTED' || range.state === 'STALE') {
      reasons.push(`value_range_${range.metric.toLowerCase()}_${range.state.toLowerCase()}`)
    }
  }
  if (staleEvidence) reasons.push('cited_value_evidence_stale')
  if (!hypothesisIsUncertain) reasons.push('hypothesis_must_remain_uncertain')
  return uniqueSorted(reasons)
}

function isUncertainStatement(statement: string): boolean {
  return /\b(may|might|could|possibly|hypothesis|potential|uncertain)\b|可能|或许|推测|假设|潜在/i.test(statement)
}

function preparedArtifact(artifact: { artifactId: string; artifactType: string; schemaVersion: string; version: string; fingerprint: string; evidenceIds: readonly string[]; entityId: string }): PreparedAgentArtifact {
  return {
    artifactId: artifact.artifactId,
    entityId: artifact.entityId,
    artifactType: artifact.artifactType,
    schemaVersion: artifact.schemaVersion,
    version: artifact.version,
    fingerprint: artifact.fingerprint,
    canonicalJson: artifact as unknown as Record<string, unknown>,
    evidenceIds: [...artifact.evidenceIds],
  }
}

function finalize(
  input: ZhiyinValueHypothesisInput,
  result: ZhiyinValueHypothesisResult,
  artifact?: PreparedAgentArtifact,
  evidenceRefs: readonly AgentEvidenceRef[] = [],
): PreparedAgentExecution {
  const parsedResult = zhiyinValueHypothesisResultSchema.parse(result)
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
    tenantId: input.context.tenantId,
    result: parsedResult,
    artifacts: artifact ? [artifact] : [],
    domainMutations: [],
    evidenceProjections: artifact ? sortedEvidenceRefs(evidenceRefs) : [],
  })))
}

function formValueHypothesis(
  input: ZhiyinValueHypothesisInput,
  qualificationArtifact: ZhiyinBuyerQualificationArtifact,
  evidenceRefs: readonly AgentEvidenceRef[],
): PreparedAgentExecution {
  assertQualificationBinding(input, qualificationArtifact)
  const sortedRefs = assertInputEvidenceClosure(input, qualificationArtifact, evidenceRefs)
  replayQualification(qualificationArtifact)

  if (qualificationArtifact.result.decision === 'REJECTED') {
    return stoppedExecution(input.context.tenantId, 'qualification_rejected', 'Qualification was rejected; no value hypothesis was formed.')
  }

  let opportunityValue: ReturnType<typeof resolveOpportunityValueRanges>
  try {
    opportunityValue = resolveOpportunityValueRanges({
      tenantId: input.context.tenantId,
      buyerCompanyId: qualificationArtifact.entityId,
      productProfile: {
        productId: qualificationArtifact.canonicalInput.productId,
        profileVersion: input.context.productProfileVersion,
        profileFingerprint: input.context.productProfileFingerprint,
      },
      evaluatedAt: input.context.asOf,
      evidence: valueEvidenceInput(input),
      assertions: valueAssertionsInput(input),
    })
  } catch (error) {
    if (error instanceof OpportunityValueError || error instanceof ZodError) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_RANGE_INVALID', error instanceof Error ? error.message : 'invalid opportunity value range')
    }
    throw error
  }

  const uncertain = isUncertainStatement(input.data.hypothesis.text)
  const reasons = reviewReasons(qualificationArtifact, opportunityValue, hasStaleEvidence(input, sortedRefs), uncertain)
  const evidenceIds = collectValueEvidenceIds(input, opportunityValue)
  const evidenceById = new Set(sortedRefs.map(({ id }) => id))
  if (evidenceIds.some((id) => !evidenceById.has(id))) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_EVIDENCE_CLOSURE', 'value artifact evidence is not closed over full evidence refs')
  }

  const qualification = {
    artifactId: qualificationArtifact.artifactId,
    artifactType: qualificationArtifact.artifactType,
    schemaVersion: qualificationArtifact.schemaVersion,
    version: qualificationArtifact.version,
    fingerprint: qualificationArtifact.fingerprint,
    contentFingerprint: qualificationArtifact.contentFingerprint,
    tenantId: qualificationArtifact.tenantId,
    entityId: qualificationArtifact.entityId,
    decision: qualificationArtifact.result.decision,
    inputFingerprint: qualificationArtifact.result.inputFingerprint,
  } as const
  const productProfile = {
    productId: qualificationArtifact.canonicalInput.productId,
    profileVersion: input.context.productProfileVersion,
    profileFingerprint: input.context.productProfileFingerprint,
  } as const

  if (reasons.length > 0) {
    const reviewContent = {
      qualification,
      qualificationEvidenceIds: [...input.data.qualificationEvidenceIds],
      productProfile,
      evaluatedAt: input.context.asOf,
      reviewReasons: reasons,
      evidenceIds,
    }
    const fingerprint = computeAgentCanonicalFingerprint(reviewContent)
    const reviewArtifact = zhiyinValueHypothesisReviewArtifactSchema.parse({
      artifactId: `zhiyin-value-hypothesis-review:${fingerprint}`,
      artifactType: 'value_hypothesis_review',
      schemaVersion: 'value-hypothesis-review/v1',
      version: ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION,
      fingerprint,
      contentFingerprint: fingerprint,
      tenantId: input.context.tenantId,
      entityId: qualificationArtifact.entityId,
      ...reviewContent,
    })
    const result = {
      status: 'needs_review' as const,
      skillId: ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
      data: {
        reviewArtifact,
        summary: 'Value hypothesis requires review because qualification, value evidence, or hypothesis uncertainty is unresolved.',
      },
      evidenceRefs: sortedRefs,
      telemetry: telemetry(),
      nextHandoffs: [],
    }
    return finalize(input, result, preparedArtifact(reviewArtifact), sortedRefs)
  }

  const content = {
    qualification,
    qualificationEvidenceIds: [...input.data.qualificationEvidenceIds],
    productProfile,
    evaluatedAt: input.context.asOf,
    opportunityValue,
    hypothesis: input.data.hypothesis,
    buyerNeed: input.data.buyerNeed,
    sellerCapability: input.data.sellerCapability,
    outcome: input.data.outcome,
    approvedProof: input.data.approvedProof,
    approvedCta: input.data.approvedCta,
    language: input.data.language,
    channel: input.data.channel,
    channelContext: input.data.channelContext,
    invalidationConditions: input.data.invalidationConditions,
    evidenceIds,
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  const artifact = zhiyinValueHypothesisArtifactSchema.parse({
    artifactId: `zhiyin-value-hypothesis:${fingerprint}`,
    artifactType: 'value_hypothesis',
    schemaVersion: 'value-hypothesis/v1',
    version: ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION,
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: input.context.tenantId,
    entityId: qualificationArtifact.entityId,
    ...content,
  })
  const result = {
    status: 'completed' as const,
    skillId: ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
    data: {
      artifact,
      summary: `Formed a value hypothesis for company ${qualificationArtifact.entityId}.`,
    },
    evidenceRefs: sortedRefs,
    telemetry: telemetry(),
    nextHandoffs: [],
  }
  return finalize(input, result, preparedArtifact(artifact), sortedRefs)
}

/**
 * Pure value-hypothesis execution. The qualification artifact and full
 * evidence refs are passed in by the caller-owned read boundary; this
 * function performs no IO, clock reads, provider calls, or persistence.
 */
export function executeZhiyinValueHypothesis(
  rawInput: unknown,
  rawQualificationArtifact: unknown,
  rawEvidenceRefs?: unknown,
): PreparedAgentExecution {
  const tenantId = safeTenantId(rawInput)
  let input: ZhiyinValueHypothesisInput
  try {
    input = zhiyinValueHypothesisInputSchema.parse(rawInput)
  } catch (error) {
    return failedExecution(
      tenantId,
      'ZHIYIN_VALUE_INPUT_INVALID',
      error instanceof Error ? error.message : 'invalid value hypothesis input',
      'Zhiyin value hypothesis input was rejected safely.',
    )
  }
  try {
    const qualificationArtifact = zhiyinBuyerQualificationArtifactSchema.parse(rawQualificationArtifact)
    const refs = rawEvidenceRefs === undefined
      ? input.evidenceRefs
      : z.array(agentEvidenceRefSchema).parse(rawEvidenceRefs)
    return formValueHypothesis(input, qualificationArtifact, refs)
  } catch (error) {
    if (error instanceof ZhiyinValueHypothesisCoreError
      || error instanceof ZodError
      || error instanceof QualificationV21InputError
      || error instanceof OpportunityValueError) {
      const code = error instanceof ZhiyinValueHypothesisCoreError ? error.code : 'ZHIYIN_VALUE_OUTPUT_INVALID'
      return failedExecution(
        tenantId,
        code,
        error instanceof Error ? error.message : 'value hypothesis failed safely',
        'Zhiyin value hypothesis was rejected safely.',
      )
    }
    throw error
  }
}

export function assertZhiyinValueHypothesisPreparedArtifactBinding(
  result: ZhiyinValueHypothesisResult,
  artifacts: readonly PreparedAgentArtifact[],
  tenantId: string,
): void {
  if (result.status === 'completed') {
    if (artifacts.length !== 1 || !('artifact' in result.data) || !isDeepStrictEqual(result.data.artifact, artifacts[0]?.canonicalJson)) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_ARTIFACT_BINDING', 'completed result artifact does not match the prepared artifact')
    }
    if (result.data.artifact.tenantId !== tenantId) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_ARTIFACT_BINDING', 'completed artifact tenant mismatch')
    }
  } else if (result.status === 'needs_review') {
    if (artifacts.length !== 1 || !('reviewArtifact' in result.data) || !isDeepStrictEqual(result.data.reviewArtifact, artifacts[0]?.canonicalJson)) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_ARTIFACT_BINDING', 'review result artifact does not match the prepared artifact')
    }
    if (result.data.reviewArtifact.tenantId !== tenantId) {
      throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_ARTIFACT_BINDING', 'review artifact tenant mismatch')
    }
  } else if (artifacts.length !== 0) {
    throw new ZhiyinValueHypothesisCoreError('ZHIYIN_VALUE_ARTIFACT_BINDING', 'terminal result cannot carry a secondary artifact')
  }
}
