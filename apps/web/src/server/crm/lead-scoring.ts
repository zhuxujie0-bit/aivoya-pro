import { createHash } from "node:crypto"

import {
  LEAD_SIGNAL_NAMES,
  type LeadSemanticSignal,
} from "../ai/lead-semantic-analysis"

export const LEAD_SCORING_RULE_VERSION = "lead-scoring/v1"

const SEMANTIC_MATURITY_WEIGHTS: Record<LeadSemanticSignal["name"], number> = {
  product_specificity: 15,
  quantity_request: 10,
  pricing_request: 15,
  sample_request: 10,
  certification_request: 10,
  delivery_request: 10,
  timeline: 15,
  budget: 10,
  authority: 10,
  engagement: 5,
  objection: 10,
  deferral: 20,
}
const SEMANTIC_SIGNAL_KEYS = new Set([
  "name",
  "polarity",
  "strength",
  "confidence",
  "reason",
  "messageIds",
  "evidenceIds",
])

export interface LeadScoringInput {
  identity?: {
    emailVerification?: "verified" | "risky" | "undeliverable" | "unknown"
    companyVerification?: "verified" | "unverified" | "unknown"
    verifiedDomain?: boolean
    exactContactMatch?: boolean
    priorLinkage?: boolean
    conflictingIdentity?: boolean
    profileCompleteness?: number
    evidenceReferences?: readonly string[]
  }
  evidence?: readonly {
    id: string
    confidence: number
  }[]
  semanticSignals?: readonly LeadSemanticSignal[] | null
  behavioral?: {
    replyProgression?: number
    engagementDepth?: number
  }
  priorityFactors?: {
    icpFit?: number
    urgency?: number
    engagement?: number
    compliancePenalty?: number
  }
}

export interface LeadScoreResult {
  credibility: number | null
  maturity: number | null
  priority: number | null
  conversion: {
    state: "uncalibrated"
    value: null
  }
  semanticProvenance: {
    state: "succeeded" | "unavailable" | "not_supplied" | "invalid"
    fingerprint: string | null
  }
  ruleVersion: typeof LEAD_SCORING_RULE_VERSION
  reasons: string[]
  warnings: string[]
  evidenceReferences: {
    messageIds: string[]
    evidenceIds: string[]
  }
}

export function computeLeadScores(input: LeadScoringInput): LeadScoreResult {
  const reasons: string[] = []
  const warnings: string[] = []
  const citedMessageIds: string[] = []
  const citedEvidenceIds: string[] = []

  const credibilityResult = computeCredibility(input, reasons, warnings, citedEvidenceIds)
  if (!credibilityResult.supported) warnings.push("credibility_pending")

  const maturityResult = computeMaturity(
    input,
    reasons,
    warnings,
    citedMessageIds,
    citedEvidenceIds,
  )
  if (!maturityResult.supported) warnings.push("maturity_pending")

  const credibility = credibilityResult.supported ? clampScore(credibilityResult.value) : null
  const maturity = maturityResult.supported ? clampScore(maturityResult.value) : null
  const priority = computePriority(
    credibility,
    maturity,
    maturityResult.semanticReady,
    input.priorityFactors,
    warnings,
  )

  return {
    credibility,
    maturity,
    priority,
    conversion: { state: "uncalibrated", value: null },
    semanticProvenance: semanticProvenance(input.semanticSignals),
    ruleVersion: LEAD_SCORING_RULE_VERSION,
    reasons,
    warnings,
    evidenceReferences: {
      messageIds: unique(citedMessageIds),
      evidenceIds: unique(citedEvidenceIds),
    },
  }
}

export function fingerprintSemanticOutcome(
  state: "succeeded" | "unavailable",
  signals: readonly LeadSemanticSignal[],
): string | null {
  if (state === "unavailable") {
    if (signals.length > 0) return null
    return sha256(JSON.stringify({ state, signals: [] }))
  }
  const validation = validateSemanticSignals(signals)
  if (!validation.semanticReady || validation.invalid) return null
  return sha256(JSON.stringify({
    state,
    signals: validation.signals.map((signal) => ({
      name: signal.name,
      polarity: signal.polarity,
      strength: signal.strength,
      confidence: signal.confidence,
      reason: signal.reason,
      messageIds: [...signal.messageIds],
      evidenceIds: [...signal.evidenceIds],
    })),
  }))
}

function semanticProvenance(
  signals: LeadScoringInput["semanticSignals"],
): LeadScoreResult["semanticProvenance"] {
  if (signals === undefined) return { state: "not_supplied", fingerprint: null }
  if (signals === null) {
    return {
      state: "unavailable",
      fingerprint: fingerprintSemanticOutcome("unavailable", []),
    }
  }
  const fingerprint = fingerprintSemanticOutcome("succeeded", signals)
  return fingerprint
    ? { state: "succeeded", fingerprint }
    : { state: "invalid", fingerprint: null }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

function computeCredibility(
  input: LeadScoringInput,
  reasons: string[],
  warnings: string[],
  citedEvidenceIds: string[],
): { supported: boolean; value: number } {
  const identity = input.identity
  let supported = false
  let value = 0

  if (identity?.emailVerification === "verified") {
    supported = true
    value += 25
    reasons.push("Verified email identity")
  } else if (identity?.emailVerification === "risky") {
    supported = true
    value += 10
    reasons.push("Risky email identity")
  } else if (identity?.emailVerification === "undeliverable") {
    supported = true
    value -= 25
    reasons.push("Undeliverable email identity")
  }

  if (identity?.companyVerification === "verified") {
    supported = true
    value += 20
    reasons.push("Verified company identity")
  } else if (identity?.companyVerification === "unverified") {
    supported = true
    value += 5
    reasons.push("Unverified company identity")
  }

  if (typeof identity?.verifiedDomain === "boolean") {
    supported = true
    if (identity.verifiedDomain) {
      value += 15
      reasons.push("Verified company domain")
    }
  }
  if (typeof identity?.exactContactMatch === "boolean") {
    supported = true
    if (identity.exactContactMatch) {
      value += 10
      reasons.push("Exact contact match")
    }
  }
  if (typeof identity?.priorLinkage === "boolean") {
    supported = true
    if (identity.priorLinkage) {
      value += 10
      reasons.push("Prior conversation or campaign linkage")
    }
  }
  if (typeof identity?.conflictingIdentity === "boolean") {
    supported = true
    if (identity.conflictingIdentity) {
      value -= 40
      reasons.push("Conflicting identity evidence")
    }
  }

  if (identity?.profileCompleteness !== undefined) {
    if (isFiniteRange(identity.profileCompleteness, 0, 1)) {
      supported = true
      value += identity.profileCompleteness * 10
    } else {
      warnings.push("invalid_profile_completeness")
    }
  }

  const validEvidence = []
  for (const evidence of input.evidence ?? []) {
    if (!isFiniteRange(evidence.confidence, 0, 1)) {
      warnings.push("invalid_evidence_confidence")
      continue
    }
    validEvidence.push(evidence)
  }
  if (validEvidence.length > 0) {
    supported = true
    value += validEvidence.reduce((sum, item) => sum + item.confidence, 0)
      / validEvidence.length
      * 10
  }

  if (supported) {
    citedEvidenceIds.push(...identity?.evidenceReferences ?? [])
    citedEvidenceIds.push(...validEvidence.map((item) => item.id))
  }
  return { supported, value }
}

function computeMaturity(
  input: LeadScoringInput,
  reasons: string[],
  warnings: string[],
  citedMessageIds: string[],
  citedEvidenceIds: string[],
): { supported: boolean; value: number; semanticReady: boolean } {
  const semanticValidation = validateSemanticSignals(input.semanticSignals)
  let supported = semanticValidation.semanticReady
  let value = 0

  if (input.semanticSignals === null) warnings.push("semantic_analysis_unavailable")
  if (semanticValidation.invalid) warnings.push("invalid_semantic_signals")
  for (const signal of semanticValidation.signals) {
    const direction = signal.polarity === "positive" ? 1 : -1
    value += SEMANTIC_MATURITY_WEIGHTS[signal.name]
      * signal.strength
      * signal.confidence
      * direction
    reasons.push(signal.reason)
    citedMessageIds.push(...signal.messageIds)
    citedEvidenceIds.push(...signal.evidenceIds)
  }

  const behavioral = input.behavioral
  if (behavioral?.replyProgression !== undefined) {
    if (isFiniteRange(behavioral.replyProgression, 0, 100)) {
      supported = true
      value += behavioral.replyProgression * 0.15
    } else {
      warnings.push("invalid_behavioral_reply_progression")
    }
  }
  if (behavioral?.engagementDepth !== undefined) {
    if (isFiniteRange(behavioral.engagementDepth, 0, 100)) {
      supported = true
      value += behavioral.engagementDepth * 0.1
    } else {
      warnings.push("invalid_behavioral_engagement_depth")
    }
  }

  return {
    supported,
    value,
    semanticReady: semanticValidation.semanticReady,
  }
}

function computePriority(
  credibility: number | null,
  maturity: number | null,
  semanticReady: boolean,
  factors: LeadScoringInput["priorityFactors"],
  warnings: string[],
): number | null {
  if (credibility === null) warnings.push("priority_pending_credibility")
  if (maturity === null) warnings.push("priority_pending_maturity")
  if (!semanticReady) warnings.push("priority_pending_semantic_analysis")

  const icpFit = priorityFactor(factors?.icpFit, "icp_fit", warnings)
  const urgency = priorityFactor(factors?.urgency, "urgency", warnings)
  const engagement = priorityFactor(factors?.engagement, "engagement", warnings)
  const compliancePenalty = priorityFactor(
    factors?.compliancePenalty,
    "compliance_penalty",
    warnings,
  )
  if (
    credibility === null
    || maturity === null
    || !semanticReady
    || icpFit === null
    || urgency === null
    || engagement === null
    || compliancePenalty === null
  ) return null

  return clampScore(
    0.35 * credibility
    + 0.4 * maturity
    + 0.1 * icpFit
    + 0.1 * urgency
    + 0.05 * engagement
    - compliancePenalty,
  )
}

function validateSemanticSignals(
  signals: LeadScoringInput["semanticSignals"],
): {
  signals: readonly LeadSemanticSignal[]
  semanticReady: boolean
  invalid: boolean
} {
  if (signals === null || signals === undefined) {
    return { signals: [], semanticReady: false, invalid: false }
  }
  if (!Array.isArray(signals) || signals.length > 20) {
    return { signals: [], semanticReady: false, invalid: true }
  }
  if (!signals.every(isValidSemanticSignal)) {
    return { signals: [], semanticReady: false, invalid: true }
  }
  return {
    signals: signals as readonly LeadSemanticSignal[],
    semanticReady: true,
    invalid: false,
  }
}

function isValidSemanticSignal(value: unknown): value is LeadSemanticSignal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const signal = value as Record<string, unknown>
  const keys = Object.keys(signal)
  return keys.length === SEMANTIC_SIGNAL_KEYS.size
    && keys.every((key) => SEMANTIC_SIGNAL_KEYS.has(key))
    && typeof signal.name === "string"
    && (LEAD_SIGNAL_NAMES as readonly string[]).includes(signal.name)
    && (signal.polarity === "positive" || signal.polarity === "negative")
    && isFiniteRange(signal.strength as number | undefined, 0, 1)
    && isFiniteRange(signal.confidence as number | undefined, 0, 1)
    && isBoundedText(signal.reason, 500)
    && isValidCitations(signal.messageIds)
    && isValidCitations(signal.evidenceIds)
    && (
      (signal.messageIds as string[]).length
      + (signal.evidenceIds as string[]).length
    ) > 0
}

function isBoundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= maximum
}

function isValidCitations(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length <= 10
    && value.every((citation) => isBoundedText(citation, 128))
    && new Set(value).size === value.length
}

function priorityFactor(
  value: number | undefined,
  name: string,
  warnings: string[],
): number | null {
  if (!isFiniteRange(value, 0, 100)) {
    warnings.push(`priority_pending_${name}`)
    return null
  }
  return value
}

function isFiniteRange(
  value: number | undefined,
  minimum: number,
  maximum: number,
): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= minimum
    && value <= maximum
}

function clampScore(value: number): number {
  return round(Math.min(100, Math.max(0, value)))
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}
