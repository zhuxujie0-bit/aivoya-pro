import { ZodError, z } from 'zod'

import {
  ZHIYIN_QUALIFY_BUYER_SKILL_ID,
  ZHIYIN_QUALIFY_MODULE_VERSION,
  ZHIYIN_QUALIFICATION_MODEL_VERSION,
  ZHIYIN_SCORE_BINDING_RECEIPT_SCHEMA_VERSION,
  ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
  ZHIYIN_SCORE_MODULE_VERSION,
  agentStableStringify,
  computeZhiyinEvaluatorDecisionBinding,
  computeAgentCanonicalFingerprint,
  sanitizeAgentErrorMessage,
  zhiyinBuyerOpportunityScoreArtifactSchema,
  zhiyinBuyerQualificationArtifactSchema,
  zhiyinEnrichmentHandoffs,
  zhiyinQualificationHandoffs,
  zhiyinQualifyBuyerInputSchema,
  zhiyinQualifyBuyerResultSchema,
  zhiyinScoreBuyerOpportunityInputSchema,
  zhiyinScoreBuyerOpportunityResultSchema,
  type AgentEvidenceRef,
  type QualificationV21Input,
  type QualificationV21Result,
  type ZhiyinCanonicalBuyerSource,
  type ZhiyinCanonicalSourceEvidence,
  type ZhiyinBuyerOpportunityScoreArtifact,
  type ZhiyinQualifyBuyerInput,
  type ZhiyinScoreBuyerOpportunityInput,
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
  CanonicalQualificationAssemblyError,
  type CanonicalBuyerSource,
  type CanonicalSourceEvidence,
} from './canonical-input-assembler.js'
import { assembleCanonicalQualificationV21Input } from './canonical-input-assembler-v2-1.js'
import {
  createProductQualificationProfile,
  type ProductQualificationProfile,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'

export const ZHIYIN_SCORE_CORE_VERSION = ZHIYIN_SCORE_MODULE_VERSION
export const ZHIYIN_QUALIFY_CORE_VERSION = ZHIYIN_QUALIFY_MODULE_VERSION

export class ZhiyinAgentCoreError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}:${message}`)
    this.name = 'ZhiyinAgentCoreError'
  }
}

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: ZHIYIN_QUALIFICATION_MODEL_VERSION,
  promptVersion: 'none/1',
} as const

/** Fallback envelope tenant for failures so early that no valid tenant exists. */
const UNKNOWN_TENANT_ID = '00000000-0000-0000-0000-000000000000'

function safeTenantId(rawInput: unknown): string {
  const parsed = z.looseObject({ context: z.looseObject({ tenantId: z.string().uuid() }) }).safeParse(rawInput)
  return parsed.success ? parsed.data.context.tenantId : UNKNOWN_TENANT_ID
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function normalizeInstant(value: string): string {
  return new Date(value).toISOString()
}

function telemetry() {
  return { ...DETERMINISTIC_TELEMETRY }
}

function failedExecution(tenantId: string, skillId: string, code: string, message: string, summary: string): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId,
    result: {
      status: 'failed',
      skillId,
      data: { reasonCode: code, summary },
      evidenceRefs: [],
      telemetry: telemetry(),
      nextHandoffs: [],
      error: { code, message: sanitizeAgentErrorMessage(message).slice(0, 2_000), retryable: false },
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function stoppedExecution(tenantId: string, skillId: string, reasonCode: string, summary: string): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId,
    result: {
      status: 'stopped',
      skillId,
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

/**
 * The score projection keeps every evaluator finding the qualifier needs for
 * replay while stripping the decision-bearing fields (`decision`,
 * `decisionConfidence`, `hardGates`, `reasons`, `warnings`). Field selection
 * only re-exports the evaluator result; no scoring logic is copied here.
 */
function projectScore(result: QualificationV21Result) {
  return {
    scoringModelVersion: result.scoringModelVersion,
    scoringModelFingerprint: result.scoringModelFingerprint,
    productQualificationProfileVersion: result.productQualificationProfileVersion,
    productQualificationProfileFingerprint: result.productQualificationProfileFingerprint,
    evaluatedAt: result.evaluatedAt,
    inputFingerprint: result.inputFingerprint,
    dimensions: result.dimensions,
    overall: result.overall,
    hardFailureFacts: result.hardFailureFacts,
    conflicts: result.conflicts,
    evidenceGaps: result.evidenceGaps,
    supportingEvidenceRefs: result.supportingEvidenceRefs,
    ignoredEvidence: result.ignoredEvidence,
  }
}

function sortedEvidenceRefs(refs: readonly AgentEvidenceRef[]): AgentEvidenceRef[] {
  return [...refs].sort((left, right) => compareUtf16(left.id, right.id))
}

/**
 * The shared V2.1 canonicalizer applies the historical `critical: false`
 * default.  Keep that evaluator behavior, but restore the raw Foundation
 * evidence presence bit in Zhiyin's frozen input snapshot so omitted and
 * explicit `false` remain distinct contract bytes.  Evidence is keyed by its
 * stable ID because canonicalization may reorder the evidence array.
 *
 * Restoring an omission is only ever safe downwards. A cross-family review showed why: when the
 * declared copy left the key out and the derived value was `true`, this deleted the one byte that
 * stops an expired critical fact. Same raw evidence, one key missing from a copy of it, and a
 * stopped run became a completed one — rejected became priority, carrying a perfectly valid
 * tamper-evident artifact, and the frozen snapshot recorded the fact as non-critical for whatever
 * replayed it later. Adding the flag to the declared copy was already refused as a binding
 * mismatch; removing it is the same disagreement and is refused the same way.
 */
function restoreRawEvidenceCriticalPresence(
  rawInput: unknown,
  canonicalInput: QualificationV21Input,
): QualificationV21Input {
  const rawEvidence = rawInput && typeof rawInput === 'object' && Array.isArray((rawInput as Record<string, unknown>).evidence)
    ? (rawInput as { evidence: unknown[] }).evidence
    : []
  const rawById = new Map<string, unknown>()
  for (const entry of rawEvidence) {
    if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).id === 'string') {
      rawById.set((entry as Record<string, unknown>).id as string, entry)
    }
  }
  return {
    ...canonicalInput,
    evidence: canonicalInput.evidence.map((entry) => {
      const rawEntry = rawById.get(entry.id)
      if (!rawEntry || typeof rawEntry !== 'object' || Object.hasOwn(rawEntry, 'critical')) return entry
      if (entry.critical === true) {
        throw new ZhiyinAgentCoreError(
          'ZHIYIN_DERIVATION_BINDING_MISMATCH',
          'declared evidence omits a criticality the derived evidence carries',
        )
      }
      const restored = { ...entry } as Record<string, unknown>
      delete restored.critical
      return restored as typeof entry
    }),
  }
}

function productProfileFromBoundArtifact(input: ZhiyinScoreBuyerOpportunityInput): ProductQualificationProfile {
  const rawProfile = input.data.profileArtifact.profile
  if (!rawProfile || typeof rawProfile !== 'object' || Array.isArray(rawProfile)) {
    throw new ZhiyinAgentCoreError('ZHIYIN_PROFILE_DERIVATION_SOURCE_INVALID', 'bound profile artifact does not contain a structured product profile')
  }
  try {
    const stored = rawProfile as ProductQualificationProfile
    const rebuilt = createProductQualificationProfile(stored as ProductQualificationProfileDraft)
    if (stored.profileFingerprint !== rebuilt.profileFingerprint
      || rebuilt.tenantId !== input.context.tenantId
      || rebuilt.productId !== input.data.profileRef.entityId
      || rebuilt.profileVersion !== input.data.profileRef.version
      || rebuilt.profileFingerprint !== input.data.profileRef.fingerprint) {
      throw new ZhiyinAgentCoreError('ZHIYIN_PROFILE_DERIVATION_SOURCE_INVALID', 'structured product profile does not match its bound artifact lineage')
    }
    return rebuilt
  } catch (error) {
    if (error instanceof ZhiyinAgentCoreError) throw error
    throw new ZhiyinAgentCoreError(
      'ZHIYIN_PROFILE_DERIVATION_SOURCE_INVALID',
      error instanceof Error ? error.message : 'structured product profile is invalid',
    )
  }
}

function derivedInputFromBoundSources(input: ZhiyinScoreBuyerOpportunityInput): QualificationV21Input {
  try {
    const assembly = assembleCanonicalQualificationV21Input({
      tenantId: input.context.tenantId,
      evaluatedAt: input.data.qualificationInput.evaluatedAt,
      profile: productProfileFromBoundArtifact(input),
      buyer: input.data.buyer as ZhiyinCanonicalBuyerSource as CanonicalBuyerSource,
      evidence: input.data.sourceEvidence as ZhiyinCanonicalSourceEvidence[] as CanonicalSourceEvidence[],
    })
    if (assembly.warnings.some((warning) => warning.startsWith('evidence_reference_missing:'))) {
      throw new ZhiyinAgentCoreError('ZHIYIN_DERIVATION_EVIDENCE_UNCLOSED', 'a buyer or profile fact references undeclared source evidence')
    }
    const canonicalInput = restoreRawEvidenceCriticalPresence(input.data.qualificationInput, assembly.input)
    const declared = input.data.qualificationInput
    const derivedBinding = {
      tenantId: canonicalInput.tenantId,
      companyId: canonicalInput.companyId,
      productId: canonicalInput.productId,
      productQualificationProfileVersion: canonicalInput.productQualificationProfileVersion,
      productQualificationProfileFingerprint: canonicalInput.productQualificationProfileFingerprint,
      evaluatedAt: canonicalInput.evaluatedAt,
      evidence: canonicalInput.evidence,
    }
    const declaredBinding = {
      tenantId: declared.tenantId,
      companyId: declared.companyId,
      productId: declared.productId,
      productQualificationProfileVersion: declared.productQualificationProfileVersion,
      productQualificationProfileFingerprint: declared.productQualificationProfileFingerprint,
      evaluatedAt: declared.evaluatedAt,
      evidence: declared.evidence,
    }
    if (agentStableStringify(derivedBinding) !== agentStableStringify(declaredBinding)) {
      throw new ZhiyinAgentCoreError('ZHIYIN_DERIVATION_BINDING_MISMATCH', 'derived evaluator binding does not match the declared evidence and lineage')
    }
    return canonicalInput
  } catch (error) {
    if (error instanceof ZhiyinAgentCoreError) throw error
    if (error instanceof CanonicalQualificationAssemblyError) {
      throw new ZhiyinAgentCoreError('ZHIYIN_DERIVATION_SOURCE_INVALID', error.message)
    }
    throw error
  }
}

/**
 * Everything about a verified identity record that this Skill can independently derive.
 *
 * It used to be the numeric skeleton alone, with component explanations stripped out. A
 * cross-family review walked a record through that had all nine components reading OBSERVED while
 * also claiming the domain was never verified at HIGH impact, inventing evidence that supported it,
 * and rewriting why each component scored — all of it endorsed and bound into the output. The
 * record is a persistent credential downstream consumes, so passing contradictory content silently
 * is an endorsement of it.
 *
 * What is deliberately not compared for equality: the identity Skill's warnings and unmapped facts,
 * its evidence gaps, and its component explanations. Those come from that Skill's own evaluator, not
 * from this one, and two evaluators construct them differently for the same honest record — so
 * demanding equality would reject records that are perfectly correct. They are checked for
 * self-consistency instead, which does not require knowing who wrote them.
 */
function identityJudgementProjection(
  source: {
    score: number | null
    coverage: number
    confidence: number
    components: readonly {
      key: string
      state: string
      score: number | null
      maxScore: number
      coverage: number
      confidence: number
      evidenceRefs: readonly string[]
      ignoredEvidence: readonly { id: string; reason: string }[]
    }[]
    evidenceRefs: readonly string[]
    ignoredEvidence: readonly { id: string; reason: string }[]
  },
) {
  return {
    identityStrength: source.score,
    evidenceCoverage: source.coverage,
    evidenceConfidence: source.confidence,
    components: source.components.map((component) => ({
      key: component.key,
      state: component.state,
      score: component.score,
      maxScore: component.maxScore,
      coverage: component.coverage,
      confidence: component.confidence,
      evidenceRefs: component.evidenceRefs,
      ignoredEvidence: component.ignoredEvidence,
    })),
    supportingEvidenceIds: source.evidenceRefs,
    ignoredEvidenceIds: source.ignoredEvidence.map(({ id }) => id),
  }
}

function assertIdentityDerivationMatchesArtifact(
  input: ZhiyinScoreBuyerOpportunityInput,
  result: QualificationV21Result,
): void {
  const artifactEvaluation = input.data.companyIdentityArtifact.evaluation
  const expected = {
    identityStrength: artifactEvaluation.identityStrength,
    evidenceCoverage: artifactEvaluation.evidenceCoverage,
    evidenceConfidence: artifactEvaluation.evidenceConfidence,
    components: artifactEvaluation.components.map((component) => ({
      key: component.key,
      state: component.state,
      score: component.score,
      maxScore: component.maxScore,
      coverage: component.coverage,
      confidence: component.confidence,
      evidenceRefs: component.evidenceRefs,
      ignoredEvidence: component.ignoredEvidence,
    })),
    supportingEvidenceIds: artifactEvaluation.supportingEvidenceIds ?? [],
    ignoredEvidenceIds: artifactEvaluation.ignoredEvidenceIds ?? [],
  }
  // A record has to be consistent with itself, whichever evaluator wrote it.
  //
  // Every gap must name a component the record actually carries, and that component must not read
  // observed. The identity evaluator builds each gap's criterion from a component key, so a
  // criterion outside that set is not a naming difference — it is a claim about something the
  // record's own component set does not cover, and there is nothing to check it against.
  //
  // The first version of this check only rejected an exact key collision. A second review round
  // pointed out that the original attack used a criterion which was not a component key at all, so
  // the check never fired on the very thing it was written for — and the commit message had said
  // otherwise. Naming a component that does not exist is now refused too.
  const componentStateByKey = new Map<string, string>(
    artifactEvaluation.components.map((component) => [component.key, component.state]),
  )
  for (const gap of artifactEvaluation.evidenceGaps ?? []) {
    const state = componentStateByKey.get(gap.criterion)
    if (state === undefined) {
      throw new ZhiyinAgentCoreError(
        'ZHIYIN_IDENTITY_DERIVATION_MISMATCH',
        'verified identity record claims a gap on a component it does not carry',
      )
    }
    if (state === 'OBSERVED') {
      throw new ZhiyinAgentCoreError(
        'ZHIYIN_IDENTITY_DERIVATION_MISMATCH',
        'verified identity record claims a gap on a component it also reports as observed',
      )
    }
  }

  const derived = identityJudgementProjection(result.dimensions.companyIdentity)
  if (agentStableStringify(derived) !== agentStableStringify(expected)
    || agentStableStringify(result.conflicts) !== agentStableStringify(artifactEvaluation.conflicts)) {
    throw new ZhiyinAgentCoreError(
      'ZHIYIN_IDENTITY_DERIVATION_MISMATCH',
      'derived company identity judgements contradict the verified identity artifact',
    )
  }
}

export function executeZhiyinScoreBuyerOpportunity(rawInput: unknown): PreparedAgentExecution {
  const tenantId = safeTenantId(rawInput)
  let input: ZhiyinScoreBuyerOpportunityInput
  try {
    input = zhiyinScoreBuyerOpportunityInputSchema.parse(rawInput)
  } catch (error) {
    return failedExecution(
      tenantId,
      ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
      'ZHIYIN_SCORE_INPUT_INVALID',
      error instanceof Error ? error.message : 'invalid score input',
      'Zhiyin score input was rejected safely.',
    )
  }
  try {
    const canonicalInput = derivedInputFromBoundSources(input)
    const evaluatedAtMs = Date.parse(canonicalInput.evaluatedAt)
    const isExpired = (evidence: { expiresAt?: string | undefined }) =>
      evidence.expiresAt !== undefined && Date.parse(evidence.expiresAt) < evaluatedAtMs
    if (!canonicalInput.evidence.some((evidence) => !isExpired(evidence))) {
      return stoppedExecution(
        tenantId,
        ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
        'no_usable_current_evidence',
        'No current usable structured evidence was available.',
      )
    }
    const critical = canonicalInput.evidence.filter((evidence) => evidence.critical)
    if (critical.length > 0 && critical.every(isExpired)) {
      return stoppedExecution(
        tenantId,
        ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
        'critical_evidence_stale',
        'All critical evidence was stale at the caller as-of.',
      )
    }

    // The evaluator is invoked exactly once; every projection below is derived
    // from this single result.
    const result = evaluateQualificationV21(canonicalInput)
    assertIdentityDerivationMatchesArtifact(input, result)

    const evidenceIds = uniqueSorted(canonicalInput.evidence.map(({ id }) => id))
    const content = {
      ...projectScore(result),
      evaluatorDecisionBinding: computeZhiyinEvaluatorDecisionBinding(result),
      canonicalInput,
      upstream: {
        profileRef: input.data.profileRef,
        companyIdentityRef: input.data.companyIdentityRef,
      },
      evidenceIds,
    }
    const fingerprint = computeAgentCanonicalFingerprint(content)
    const artifact: ZhiyinBuyerOpportunityScoreArtifact = zhiyinBuyerOpportunityScoreArtifactSchema.parse({
      artifactId: `zhiyin-score:${fingerprint}`,
      artifactType: 'buyer_opportunity_score',
      schemaVersion: 'buyer-opportunity-score/v1',
      version: ZHIYIN_QUALIFICATION_MODEL_VERSION,
      fingerprint,
      contentFingerprint: fingerprint,
      tenantId: input.context.tenantId,
      entityId: canonicalInput.companyId,
      ...content,
    })

    const status = result.decision === 'NEEDS_ENRICHMENT' ? 'needs_review' as const : 'completed' as const
    const nextHandoffs = status === 'completed' ? ['zhiyin/qualify-buyer' as const] : zhiyinEnrichmentHandoffs(result)
    const evidenceRefs = sortedEvidenceRefs(input.evidenceRefs)
    const skillResult = zhiyinScoreBuyerOpportunityResultSchema.parse({
      status,
      skillId: ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
      data: {
        artifact,
        summary: status === 'completed'
          ? `Scored buyer opportunity for company ${canonicalInput.companyId}.`
          : `Scored buyer opportunity for company ${canonicalInput.companyId}; enrichment gaps remain.`,
      },
      evidenceRefs,
      telemetry: telemetry(),
      nextHandoffs,
    })
    const preparedArtifact: PreparedAgentArtifact = {
      artifactId: artifact.artifactId,
      entityId: artifact.entityId,
      artifactType: artifact.artifactType,
      schemaVersion: artifact.schemaVersion,
      version: artifact.version,
      fingerprint: artifact.fingerprint,
      canonicalJson: artifact as unknown as Record<string, unknown>,
      evidenceIds: [...artifact.evidenceIds],
    }
    return preparedAgentExecutionSchema.parse({
      tenantId: input.context.tenantId,
      result: skillResult,
      artifacts: [preparedArtifact],
      domainMutations: [],
      evidenceProjections: evidenceRefs,
    })
  } catch (error) {
    if (error instanceof QualificationV21InputError) {
      return failedExecution(
        tenantId,
        ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
        'ZHIYIN_EVALUATOR_REJECTED_INPUT',
        error.message,
        'Zhiyin evaluator rejected the canonical input safely.',
      )
    }
    if (error instanceof ZhiyinAgentCoreError || error instanceof ZodError) {
      return failedExecution(
        tenantId,
        ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
        error instanceof ZhiyinAgentCoreError ? error.code : 'ZHIYIN_SCORE_OUTPUT_INVALID',
        error.message,
        'Zhiyin score output was rejected safely.',
      )
    }
    throw error
  }
}

export function executeZhiyinQualifyBuyer(rawInput: unknown): PreparedAgentExecution {
  const tenantId = safeTenantId(rawInput)
  let input: ZhiyinQualifyBuyerInput
  try {
    input = zhiyinQualifyBuyerInputSchema.parse(rawInput)
  } catch (error) {
    return failedExecution(
      tenantId,
      ZHIYIN_QUALIFY_BUYER_SKILL_ID,
      'ZHIYIN_QUALIFY_INPUT_INVALID',
      error instanceof Error ? error.message : 'invalid qualify input',
      'Zhiyin qualify input was rejected safely.',
    )
  }
  try {
    const score = input.data.scoreArtifact

    // Replay the immutable snapshot through the same evaluator, exactly once.
    const replayed = evaluateQualificationV21(score.canonicalInput)
    const expectedDecisionBinding = computeZhiyinEvaluatorDecisionBinding(replayed)
    if (agentStableStringify(score.evaluatorDecisionBinding) !== agentStableStringify(expectedDecisionBinding)) {
      throw new ZhiyinAgentCoreError('ZHIYIN_SCORE_DECISION_BINDING_DRIFT', 'score evaluator decision binding does not match the canonical replay')
    }
    const storedProjection = projectScore(score as unknown as QualificationV21Result)
    const replayedProjection = projectScore(replayed)
    if (agentStableStringify(storedProjection) !== agentStableStringify(replayedProjection)) {
      throw new ZhiyinAgentCoreError('ZHIYIN_SCORE_REPLAY_DRIFT', 'score projection does not match the canonical replay')
    }

    if (normalizeInstant(input.context.asOf) !== normalizeInstant(score.evaluatedAt)) {
      return stoppedExecution(
        tenantId,
        ZHIYIN_QUALIFY_BUYER_SKILL_ID,
        'score_as_of_not_applicable',
        'Score as-of does not apply to the requested qualification context.',
      )
    }
    if (input.context.productProfileVersion !== score.productQualificationProfileVersion
      || input.context.productProfileFingerprint !== score.productQualificationProfileFingerprint) {
      return stoppedExecution(
        tenantId,
        ZHIYIN_QUALIFY_BUYER_SKILL_ID,
        'score_profile_not_applicable',
        'Score profile binding does not apply to the requested qualification context.',
      )
    }

    // The evaluator owns the decision; the qualifier adopts it verbatim.
    const status = replayed.decision === 'NEEDS_ENRICHMENT' ? 'needs_review' as const : 'completed' as const
    const nextHandoffs = status === 'completed'
      ? zhiyinQualificationHandoffs(replayed.decision)
      : zhiyinEnrichmentHandoffs(replayed)

    const sourceScoreContent = {
      canonicalInput: score.canonicalInput,
      scoreProjection: projectScore(replayed),
      evaluatorDecisionBinding: expectedDecisionBinding,
      upstream: score.upstream,
      evidenceIds: [...score.evidenceIds],
    }
    const sourceScoreIdentity = {
      artifactId: score.artifactId,
      artifactType: score.artifactType,
      schemaVersion: score.schemaVersion,
      version: score.version,
      fingerprint: score.fingerprint,
      contentFingerprint: score.contentFingerprint,
      tenantId: score.tenantId,
      entityId: score.entityId,
    }
    const scoreBindingReceiptContent = {
      sourceScore: sourceScoreIdentity,
      ...sourceScoreContent,
    }
    const scoreBindingReceiptFingerprint = computeAgentCanonicalFingerprint(scoreBindingReceiptContent)
    const content = {
      sourceScore: sourceScoreIdentity,
      scoreBindingReceipt: {
        receiptId: `zhiyin-score-binding-receipt:${scoreBindingReceiptFingerprint}`,
        schemaVersion: ZHIYIN_SCORE_BINDING_RECEIPT_SCHEMA_VERSION,
        fingerprint: scoreBindingReceiptFingerprint,
        ...scoreBindingReceiptContent,
      },
      canonicalInput: score.canonicalInput,
      scoreProjection: projectScore(replayed),
      evaluatorDecisionBinding: expectedDecisionBinding,
      result: replayed,
      evidenceIds: [...score.evidenceIds],
    }
    const fingerprint = computeAgentCanonicalFingerprint(content)
    const artifact = zhiyinBuyerQualificationArtifactSchema.parse({
      artifactId: `zhiyin-qualification:${fingerprint}`,
      artifactType: 'buyer_qualification',
      schemaVersion: 'buyer-qualification/v1',
      version: ZHIYIN_QUALIFICATION_MODEL_VERSION,
      fingerprint,
      contentFingerprint: fingerprint,
      tenantId: score.tenantId,
      entityId: score.entityId,
      ...content,
    })

    const evidenceRefs = sortedEvidenceRefs(input.evidenceRefs)
    const skillResult = zhiyinQualifyBuyerResultSchema.parse({
      status,
      skillId: ZHIYIN_QUALIFY_BUYER_SKILL_ID,
      data: {
        artifact,
        summary: status === 'completed'
          ? `Qualified company ${score.entityId} as ${replayed.decision}.`
          : `Qualification of company ${score.entityId} requires enrichment.`,
      },
      evidenceRefs,
      telemetry: telemetry(),
      nextHandoffs,
    })
    const preparedArtifact: PreparedAgentArtifact = {
      artifactId: artifact.artifactId,
      entityId: artifact.entityId,
      artifactType: artifact.artifactType,
      schemaVersion: artifact.schemaVersion,
      version: artifact.version,
      fingerprint: artifact.fingerprint,
      canonicalJson: artifact as unknown as Record<string, unknown>,
      evidenceIds: [...artifact.evidenceIds],
    }
    return preparedAgentExecutionSchema.parse({
      tenantId: input.context.tenantId,
      result: skillResult,
      artifacts: [preparedArtifact],
      domainMutations: [],
      evidenceProjections: evidenceRefs,
    })
  } catch (error) {
    if (error instanceof ZhiyinAgentCoreError
      || error instanceof QualificationV21InputError
      || error instanceof ZodError) {
      const code = error instanceof ZhiyinAgentCoreError
        ? error.code
        : error instanceof QualificationV21InputError
          ? 'ZHIYIN_SCORE_REPLAY_DRIFT'
          : 'ZHIYIN_QUALIFY_OUTPUT_INVALID'
      return failedExecution(
        tenantId,
        ZHIYIN_QUALIFY_BUYER_SKILL_ID,
        code,
        error.message,
        'Zhiyin qualification was rejected safely.',
      )
    }
    throw error
  }
}
