import type { QualificationV21Result, QualificationV2Result } from '@aivoya/contracts'

import {
  assembleCanonicalQualificationInput,
  type CanonicalBuyerSource,
  type CanonicalProductProfileSource,
  type CanonicalQualificationAssemblyResult,
  type CanonicalSourceEvidence,
} from './canonical-input-assembler.js'
import {
  assembleCanonicalQualificationV21Input,
  type CanonicalQualificationV21AssemblyResult,
} from './canonical-input-assembler-v2-1.js'
import type { ProductQualificationProfile } from './product-qualification-profile.js'
import { evaluateQualificationV2 } from './qualification-v2.js'
import { evaluateQualificationV21 } from './qualification-v2-1.js'

/**
 * All caller-supplied facts needed to evaluate one historical buyer through
 * both qualification shadows. The two profile evidence arrays intentionally
 * remain separate because V2 and V2.1 use different profile representations.
 */
export interface HistoricalShadowSingleRecordInput {
  tenantId: string
  evaluatedAt: string
  profile: CanonicalProductProfileSource
  qualificationProfile: ProductQualificationProfile
  productEvidence: readonly CanonicalSourceEvidence[]
  qualificationProfileEvidence: readonly CanonicalSourceEvidence[]
  buyer: CanonicalBuyerSource
  buyerEvidence: readonly CanonicalSourceEvidence[]
}

export interface HistoricalShadowSingleRecordEvaluation {
  assembly: CanonicalQualificationAssemblyResult
  qualificationV2: QualificationV2Result
  assemblyV21: CanonicalQualificationV21AssemblyResult
  qualificationV21: QualificationV21Result
}

export class HistoricalShadowEvaluationError extends Error {
  constructor(readonly code: 'HISTORICAL_SHADOW_PRODUCT_MISMATCH') {
    super(code)
    this.name = 'HistoricalShadowEvaluationError'
  }
}

/**
 * Evaluate one historical buyer in parallel V2 and V2.1 shadows.
 *
 * This is deliberately a pure orchestration boundary: all validation,
 * scoring, hard gates, evidence confidence, warnings, fingerprints, and
 * decisions remain owned by the existing assemblers and evaluators. No
 * current time, repository, provider, or environment state is consulted.
 */
export function evaluateHistoricalQualificationRecord(
  input: HistoricalShadowSingleRecordInput,
): HistoricalShadowSingleRecordEvaluation {
  if (input.profile.productId !== input.qualificationProfile.productId) {
    throw new HistoricalShadowEvaluationError('HISTORICAL_SHADOW_PRODUCT_MISMATCH')
  }
  const assembly = assembleCanonicalQualificationInput({
    tenantId: input.tenantId,
    evaluatedAt: input.evaluatedAt,
    profile: input.profile,
    buyer: input.buyer,
    evidence: [...input.productEvidence, ...input.buyerEvidence],
  })
  const qualificationV2 = evaluateQualificationV2(assembly.input)
  const assemblyV21 = assembleCanonicalQualificationV21Input({
    tenantId: input.tenantId,
    evaluatedAt: input.evaluatedAt,
    profile: input.qualificationProfile,
    buyer: input.buyer,
    evidence: [...input.qualificationProfileEvidence, ...input.buyerEvidence],
  })
  const qualificationV21 = evaluateQualificationV21(assemblyV21.input)
  return { assembly, qualificationV2, assemblyV21, qualificationV21 }
}
