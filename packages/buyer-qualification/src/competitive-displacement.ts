import { createHash } from 'node:crypto'

import {
  COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS,
  competitiveDisplacementFactSchema,
  competitiveDisplacementResultSchema,
  type CompetitiveDisplacementFact,
  type CompetitiveDisplacementResult,
} from '@aivoya/contracts'

type FactState = 'OBSERVED' | 'INFERRED' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED' | 'NOT_APPLICABLE'
type FactKind = 'BOOLEAN' | 'NUMBER' | 'SET' | 'RANGE'
type ComparisonRule = 'BOOLEAN_TRUE_IS_BETTER' | 'HIGHER_IS_BETTER' | 'LOWER_IS_BETTER' | 'SET_COVERAGE' | 'RANGE_COVERAGE'

export interface CompetitiveDisplacementEvidence {
  id: string
  tenantId: string
  structured: boolean
  confidence: number
  observedAt: string
  expiresAt?: string
}

interface CompetitiveDisplacementFactInputBase {
  key: string
  state: FactState
  evidenceRefs: string[]
  reason: string
  derivation?: { ruleId: string; inputEvidenceRefs: string[] }
  contradiction?: { reason: string; evidenceRefs: string[] }
}

export type CompetitiveDisplacementFactInput =
  | (CompetitiveDisplacementFactInputBase & { kind: 'BOOLEAN'; value?: boolean })
  | (CompetitiveDisplacementFactInputBase & { kind: 'SET'; value?: string[] })
  | (CompetitiveDisplacementFactInputBase & { kind: 'NUMBER'; value?: number; unit: string; basis: string })
  | (CompetitiveDisplacementFactInputBase & { kind: 'RANGE'; value?: { lowerBound: number; upperBound: number }; unit: string; basis: string })

export interface CompetitiveDisplacementCriterionInput {
  key: string
  sellerFact: CompetitiveDisplacementFactInput
  incumbentFact: CompetitiveDisplacementFactInput
  rule: ComparisonRule
}

export interface CompetitiveDisplacementStabilityFactorInput {
  value?: boolean
  evidenceRefs: string[]
  explanation: string
}

export interface ResolveCompetitiveDisplacementInput {
  tenantId: string
  buyerCompanyId: string
  productProfile: { productId: string; profileVersion: string; profileFingerprint: string }
  evaluatedAt: string
  evidence: CompetitiveDisplacementEvidence[]
  criteria: CompetitiveDisplacementCriterionInput[]
  stabilityFactors: Record<(typeof COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS)[number], CompetitiveDisplacementStabilityFactorInput>
}

interface NormalizedFact {
  fact: CompetitiveDisplacementFact
  confidence?: number
}

interface NormalizedCriterion {
  key: string
  seller: NormalizedFact
  incumbent: NormalizedFact
  rule: ComparisonRule
}

const MODEL_VERSION = 'competitive-displacement/v1' as const
const INPUT_KEYS = new Set(['tenantId', 'buyerCompanyId', 'productProfile', 'evaluatedAt', 'evidence', 'criteria', 'stabilityFactors'])
const PROFILE_KEYS = new Set(['productId', 'profileVersion', 'profileFingerprint'])
const EVIDENCE_KEYS = new Set(['id', 'tenantId', 'structured', 'confidence', 'observedAt', 'expiresAt'])
const FACT_KEYS = new Set(['key', 'kind', 'state', 'value', 'unit', 'basis', 'evidenceRefs', 'reason', 'derivation', 'contradiction'])
const CRITERION_KEYS = new Set(['key', 'sellerFact', 'incumbentFact', 'rule'])
const DERIVATION_KEYS = new Set(['ruleId', 'inputEvidenceRefs'])
const CONTRADICTION_KEYS = new Set(['reason', 'evidenceRefs'])
const RANGE_VALUE_KEYS = new Set(['lowerBound', 'upperBound'])
const STABILITY_FACTOR_KEYS = new Set(COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS)
const STABILITY_FACTOR_FIELDS = new Set(['value', 'evidenceRefs', 'explanation'])
const RULE_KIND: Record<ComparisonRule, FactKind> = {
  BOOLEAN_TRUE_IS_BETTER: 'BOOLEAN',
  HIGHER_IS_BETTER: 'NUMBER',
  LOWER_IS_BETTER: 'NUMBER',
  SET_COVERAGE: 'SET',
  RANGE_COVERAGE: 'RANGE',
}
const MODEL_FINGERPRINT = sha256(canonicalJson({
  modelVersion: MODEL_VERSION,
  rules: RULE_KIND,
  stabilityFactors: COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS,
  comparison: 'exact_structured_values_only',
  compatibility: 'numeric_and_range_require_exact_unit_and_basis_without_conversion',
  stateSemantics: ['OBSERVED', 'INFERRED', 'UNKNOWN', 'STALE', 'CONTRADICTED', 'NOT_APPLICABLE'],
  constraintSemantics: 'explicit_false_seller_against_incumbent_true',
  stabilitySemantics: 'expired_factor_evidence_resolves_to_UNKNOWN',
  confidence: 'minimum_supporting_evidence_confidence',
  confidencePrecision: 'exact finite input confidence',
  timestampPrecision: 'ISO timestamps allow zero to three fractional digits; millisecond precision only',
  stale: 'caller_supplied_evaluation_timestamp',
  inputValidation: 'runtime facts and criteria reject unknown fields',
  findingSemantics: 'stale findings preserve values and unresolved gaps scope by unresolved side',
}))

export class CompetitiveDisplacementError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CompetitiveDisplacementError'
  }
}

export function resolveCompetitiveDisplacement(input: ResolveCompetitiveDisplacementInput): CompetitiveDisplacementResult {
  assertKnownKeys(input, INPUT_KEYS, 'input')
  assertKnownKeys(input.productProfile, PROFILE_KEYS, 'productProfile')
  const tenantId = requiredText(input.tenantId, 'tenantId')
  const buyerCompanyId = requiredText(input.buyerCompanyId, 'buyerCompanyId')
  const productProfile = {
    productId: requiredText(input.productProfile.productId, 'productProfile.productId'),
    profileVersion: requiredText(input.productProfile.profileVersion, 'productProfile.profileVersion'),
    profileFingerprint: fingerprint(input.productProfile.profileFingerprint, 'productProfile.profileFingerprint'),
  }
  const evaluatedAt = dateTime(input.evaluatedAt, 'evaluatedAt')
  const evidence = normalizeEvidence(input.evidence, tenantId, evaluatedAt)
  const evidenceById = new Map(evidence.map((item) => [item.id, item]))
  const criteria = normalizeCriteria(input.criteria, evidenceById, evaluatedAt)
  const stability = normalizeStability(input.stabilityFactors, evidenceById, evaluatedAt)
  const findings = criteria.map(resolveCriterion)
  const evidenceGaps = findings.filter((finding) => finding.kind === 'GAP').map((finding) => ({
    criterionKey: finding.criterionKey,
    rule: finding.rule,
    sellerState: finding.sellerState,
    incumbentState: finding.incumbentState,
    reason: finding.gap!.reason,
    evidenceRefs: finding.evidenceRefs,
    suggestedEvidenceType: 'structured-comparison-evidence',
  }))
  const inputFingerprint = sha256(canonicalJson({
    tenantId, buyerCompanyId, productProfile, evaluatedAt: evaluatedAt.toISOString(), evidence, criteria, stabilityFactors: stability.factors,
  }))

  try {
    return competitiveDisplacementResultSchema.parse({
      modelVersion: MODEL_VERSION,
      modelFingerprint: MODEL_FINGERPRINT,
      inputFingerprint,
      tenantId,
      buyerCompanyId,
      productProfile,
      evaluatedAt: evaluatedAt.toISOString(),
      findings,
      stability,
      evidenceGaps,
      warnings: [],
    })
  } catch (error) {
    throw new CompetitiveDisplacementError(error instanceof Error ? error.message : 'Competitive displacement result is invalid')
  }
}

function normalizeEvidence(
  evidence: readonly CompetitiveDisplacementEvidence[],
  tenantId: string,
  evaluatedAt: Date,
): CompetitiveDisplacementEvidence[] {
  strictArray<CompetitiveDisplacementEvidence>(evidence, 'evidence')
  const normalized = evidence.map((item) => {
    if (!item || typeof item !== 'object') throw new CompetitiveDisplacementError('Evidence must be an object')
    const unknownKeys = Object.keys(item).filter((key) => !EVIDENCE_KEYS.has(key))
    if (unknownKeys.length > 0) throw new CompetitiveDisplacementError(`Evidence contains unknown fields: ${unknownKeys.join(', ')}`)
    const id = requiredText(item.id, 'evidence.id')
    if (requiredText(item.tenantId, `evidence ${id} tenantId`) !== tenantId) throw new CompetitiveDisplacementError(`Evidence ${id} belongs to another tenant`)
    if (item.structured !== true) throw new CompetitiveDisplacementError(`Evidence ${id} must be structured`)
    if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) throw new CompetitiveDisplacementError(`Evidence ${id} confidence must be between zero and one`)
    const observedAt = dateTime(item.observedAt, `evidence ${id} observedAt`)
    if (observedAt.getTime() > evaluatedAt.getTime()) throw new CompetitiveDisplacementError(`Evidence ${id} was observed after evaluation`)
    const hasExpiresAt = Object.prototype.hasOwnProperty.call(item, 'expiresAt')
    const expiresAt = hasExpiresAt ? dateTime(item.expiresAt, `evidence ${id} expiresAt`) : undefined
    if (expiresAt && expiresAt.getTime() < observedAt.getTime()) throw new CompetitiveDisplacementError(`Evidence ${id} expires before it was observed`)
    return { id, tenantId, structured: true, confidence: item.confidence, observedAt: observedAt.toISOString(), ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}) }
  }).sort((left, right) => codeUnitCompare(left.id, right.id))
  const duplicate = normalized.find((item, index) => index > 0 && normalized[index - 1]!.id === item.id)
  if (duplicate) throw new CompetitiveDisplacementError(`Duplicate evidence ids are not allowed: ${duplicate.id}`)
  return normalized
}

function normalizeCriteria(
  criteria: readonly CompetitiveDisplacementCriterionInput[],
  evidenceById: ReadonlyMap<string, CompetitiveDisplacementEvidence>,
  evaluatedAt: Date,
): NormalizedCriterion[] {
  strictArray<CompetitiveDisplacementCriterionInput>(criteria, 'criteria')
  const normalized = criteria.map((criterion, index) => {
    assertKnownKeys(criterion, CRITERION_KEYS, `criteria[${index}]`)
    assertKnownKeys(criterion.sellerFact, FACT_KEYS, `criteria[${index}].sellerFact`)
    assertKnownKeys(criterion.incumbentFact, FACT_KEYS, `criteria[${index}].incumbentFact`)
    const key = requiredText(criterion.key, `criteria[${index}].key`)
    const expectedKind = RULE_KIND[criterion.rule]
    if (!expectedKind) throw new CompetitiveDisplacementError(`criteria[${index}] has an unsupported comparison rule`)
    if (criterion.sellerFact.kind !== expectedKind || criterion.incumbentFact.kind !== expectedKind) {
      throw new CompetitiveDisplacementError(`${criterion.rule} requires ${expectedKind} facts`)
    }
    return {
      key,
      rule: criterion.rule,
      seller: normalizeFact(criterion.sellerFact, `criteria[${index}].sellerFact`, evidenceById, evaluatedAt),
      incumbent: normalizeFact(criterion.incumbentFact, `criteria[${index}].incumbentFact`, evidenceById, evaluatedAt),
    }
  }).sort((left, right) => codeUnitCompare(left.key, right.key))
  const duplicate = normalized.find((item, index) => index > 0 && normalized[index - 1]!.key === item.key)
  if (duplicate) throw new CompetitiveDisplacementError(`Duplicate criterion keys are not allowed: ${duplicate.key}`)
  return normalized
}

function normalizeFact(
  input: CompetitiveDisplacementFactInput,
  label: string,
  evidenceById: ReadonlyMap<string, CompetitiveDisplacementEvidence>,
  evaluatedAt: Date,
): NormalizedFact {
  assertKnownKeys(input, FACT_KEYS, label)
  if (input.derivation !== undefined) assertKnownKeys(input.derivation, DERIVATION_KEYS, `${label}.derivation`)
  if (input.contradiction !== undefined) assertKnownKeys(input.contradiction, CONTRADICTION_KEYS, `${label}.contradiction`)
  const evidenceRefs = references(input.evidenceRefs, `${label}.evidenceRefs`, evidenceById)
  const derivation = input.derivation ? {
    ruleId: requiredText(input.derivation.ruleId, `${label}.derivation.ruleId`),
    inputEvidenceRefs: references(input.derivation.inputEvidenceRefs, `${label}.derivation.inputEvidenceRefs`, evidenceById),
  } : undefined
  const contradiction = input.contradiction ? {
    reason: requiredText(input.contradiction.reason, `${label}.contradiction.reason`),
    evidenceRefs: references(input.contradiction.evidenceRefs, `${label}.contradiction.evidenceRefs`, evidenceById),
  } : undefined
  const allRefs = uniqueSorted([...evidenceRefs, ...(derivation?.inputEvidenceRefs ?? [])])
  const stale = allRefs.length > 0 && allRefs.every((ref) => {
    const expiry = evidenceById.get(ref)!.expiresAt
    return Boolean(expiry && new Date(expiry).getTime() <= evaluatedAt.getTime())
  })
  const originalFact = {
    key: requiredText(input.key, `${label}.key`),
    kind: input.kind,
    state: input.state,
    ...(input.value === undefined ? {} : { value: normalizeValue(input) }),
    ...(input.kind === 'NUMBER' || input.kind === 'RANGE' ? {
      unit: requiredText(input.unit, `${label}.unit`),
      basis: requiredText(input.basis, `${label}.basis`),
    } : {}),
    evidenceRefs,
    reason: requiredText(input.reason, `${label}.reason`),
    ...(derivation ? { derivation } : {}),
    ...(contradiction ? { contradiction } : {}),
  }
  parseFact(originalFact, label)
  const state = stale && (input.state === 'OBSERVED' || input.state === 'INFERRED') ? 'STALE' : input.state
  const { derivation: originalDerivation, ...factWithoutDerivation } = originalFact
  const fact = {
    ...factWithoutDerivation,
    state,
    evidenceRefs: state === 'STALE' ? allRefs : evidenceRefs,
    ...(state === 'INFERRED' && originalDerivation ? { derivation: originalDerivation } : {}),
  }
  const parsed = parseFact(fact, label)
  return { fact: parsed, ...(allRefs.length ? { confidence: minimum(allRefs.map((ref) => evidenceById.get(ref)!.confidence)) } : {}) }
}

function parseFact(value: unknown, label: string): CompetitiveDisplacementFact {
  try {
    return competitiveDisplacementFactSchema.parse(value)
  } catch (error) {
    throw new CompetitiveDisplacementError(error instanceof Error ? error.message : `${label} is invalid`)
  }
}

function normalizeValue(input: CompetitiveDisplacementFactInput): boolean | number | string[] | { lowerBound: number; upperBound: number } {
  if (input.kind === 'SET') {
    const value = input.value
    strictArray<string>(value, `${input.key}.value`)
    return uniqueSorted(value.map((item) => requiredText(item, `${input.key}.value`)))
  }
  if (input.kind === 'RANGE') {
    if (!input.value || typeof input.value !== 'object' || Array.isArray(input.value)) throw new CompetitiveDisplacementError(`${input.key} RANGE facts require bounds`)
    assertKnownKeys(input.value, RANGE_VALUE_KEYS, `${input.key}.value`)
    return { lowerBound: input.value.lowerBound, upperBound: input.value.upperBound }
  }
  if (input.kind === 'BOOLEAN' && typeof input.value !== 'boolean') throw new CompetitiveDisplacementError(`${input.key} BOOLEAN facts require a boolean value`)
  if (input.kind === 'NUMBER' && (typeof input.value !== 'number' || !Number.isFinite(input.value))) throw new CompetitiveDisplacementError(`${input.key} NUMBER facts require a finite number value`)
  return input.value as boolean | number
}

function normalizeStability(
  factors: ResolveCompetitiveDisplacementInput['stabilityFactors'],
  evidenceById: ReadonlyMap<string, CompetitiveDisplacementEvidence>,
  evaluatedAt: Date,
) {
  assertKnownKeys(factors, STABILITY_FACTOR_KEYS, 'stabilityFactors')
  const keys = Object.keys(factors).sort()
  const expected = [...COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS].sort()
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) throw new CompetitiveDisplacementError('stabilityFactors must contain exactly the four named stability factors')
  const normalizedFactors = Object.fromEntries(COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS.map((key) => {
    const factor = factors[key]
    assertKnownKeys(factor, STABILITY_FACTOR_FIELDS, `stabilityFactors.${key}`)
    if (factor.value !== undefined && typeof factor.value !== 'boolean') throw new CompetitiveDisplacementError(`stabilityFactors.${key}.value must be boolean`)
    const evidenceRefs = references(factor.evidenceRefs, `stabilityFactors.${key}.evidenceRefs`, evidenceById)
    if (factor.value !== undefined && evidenceRefs.length === 0) throw new CompetitiveDisplacementError(`stabilityFactors.${key} requires evidence when known`)
    const expired = evidenceRefs.some((ref) => {
      const expiresAt = evidenceById.get(ref)!.expiresAt
      return Boolean(expiresAt && new Date(expiresAt).getTime() <= evaluatedAt.getTime())
    })
    return [key, { ...(factor.value === undefined || expired ? {} : { value: factor.value }), evidenceRefs, explanation: requiredText(factor.explanation, `stabilityFactors.${key}.explanation`) }]
  })) as CompetitiveDisplacementResult['stability']['factors']
  const allFactors = Object.values(normalizedFactors)
  const state = allFactors.some((factor) => factor.value === undefined)
    ? 'UNKNOWN'
    : allFactors.every((factor) => factor.value)
      ? 'STABLE'
      : 'NOT_STABLE'
  const evidenceRefs = uniqueSorted(allFactors.flatMap((factor) => factor.evidenceRefs))
  return {
    factors: normalizedFactors,
    state,
    evidenceRefs,
    explanation: state === 'STABLE'
      ? 'Every explicit incumbent stability factor is true.'
      : state === 'NOT_STABLE'
        ? 'At least one explicit incumbent stability factor is false.'
        : 'At least one explicit incumbent stability factor is unresolved.',
  }
}

function resolveCriterion(criterion: NormalizedCriterion) {
  const seller = criterion.seller.fact
  const incumbent = criterion.incumbent.fact
  const evidenceRefs = uniqueSorted([...factEvidenceRefs(seller), ...factEvidenceRefs(incumbent)])
  const sellerResolved = resolved(seller)
  const incumbentResolved = resolved(incumbent)
  const unresolved = !sellerResolved || !incumbentResolved
  const incompatible = hasIncompatibleMeasurement(criterion)
  if (unresolved || incompatible) {
    const affectedSide = !sellerResolved && !incumbentResolved ? 'BOTH' : !sellerResolved ? 'SELLER' : !incumbentResolved ? 'INCUMBENT' : 'INCOMPATIBLE'
    const incompatibleOnly = sellerResolved && incumbentResolved && incompatible
    const reason = incompatibleOnly
      ? 'Seller and incumbent units or bases are incompatible; no conversion is performed.'
      : 'Seller or incumbent comparison evidence is unresolved, stale, contradicted, or not applicable.'
    return finding('GAP', criterion, evidenceRefs, reason, { reason, affectedSide })
  }
  if (criterion.rule === 'BOOLEAN_TRUE_IS_BETTER' && seller.value === false && incumbent.value === true) {
    return finding('CONSTRAINT', criterion, evidenceRefs, 'The seller explicitly lacks a capability required by the satisfied comparison.', undefined, {
      sellerFactKey: seller.key,
      reason: 'The seller explicitly reports false for the comparison capability.',
    })
  }
  const comparison = compare(criterion)
  const kind = comparison === 0 ? 'PARITY' : comparison > 0 ? 'ADVANTAGE' : 'DISADVANTAGE'
  return finding(kind, criterion, evidenceRefs, `The seller is a ${kind.toLowerCase()} under ${criterion.rule}.`)
}

function compare(criterion: NormalizedCriterion): number {
  const seller = criterion.seller.fact.value!
  const incumbent = criterion.incumbent.fact.value!
  if (criterion.rule === 'BOOLEAN_TRUE_IS_BETTER') return Number(seller) - Number(incumbent)
  if (criterion.rule === 'HIGHER_IS_BETTER') return Number(seller) - Number(incumbent)
  if (criterion.rule === 'LOWER_IS_BETTER') return Number(incumbent) - Number(seller)
  if (criterion.rule === 'SET_COVERAGE') {
    const sellerSet = new Set(seller as string[])
    const incumbentSet = new Set(incumbent as string[])
    const covers = [...incumbentSet].every((item) => sellerSet.has(item))
    return covers ? sellerSet.size === incumbentSet.size ? 0 : 1 : -1
  }
  const sellerRange = seller as { lowerBound: number; upperBound: number }
  const incumbentRange = incumbent as { lowerBound: number; upperBound: number }
  const covers = sellerRange.lowerBound <= incumbentRange.lowerBound && sellerRange.upperBound >= incumbentRange.upperBound
  return covers ? sellerRange.lowerBound === incumbentRange.lowerBound && sellerRange.upperBound === incumbentRange.upperBound ? 0 : 1 : -1
}

function finding(
  kind: 'ADVANTAGE' | 'DISADVANTAGE' | 'PARITY' | 'GAP' | 'CONSTRAINT',
  criterion: NormalizedCriterion,
  evidenceRefs: string[],
  explanation: string,
  gap?: { reason: string; affectedSide: 'SELLER' | 'INCUMBENT' | 'BOTH' | 'INCOMPATIBLE' },
  constraint?: { sellerFactKey: string; reason: string },
) {
  const seller = criterion.seller.fact
  const incumbent = criterion.incumbent.fact
  return {
    kind, criterionKey: criterion.key, rule: criterion.rule,
    sellerState: seller.state, incumbentState: incumbent.state,
    ...(seller.value === undefined ? {} : { sellerValue: seller.value }),
    ...(incumbent.value === undefined ? {} : { incumbentValue: incumbent.value }),
    evidenceRefs, explanation,
    ...(gap ? { gap } : {}),
    ...(constraint ? { constraint } : {}),
  }
}

function assertKnownKeys(value: unknown, allowedKeys: ReadonlySet<string>, label: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CompetitiveDisplacementError(`${label} must be an object`)
  const unknownKeys = Object.keys(value).filter((key) => !allowedKeys.has(key))
  if (unknownKeys.length > 0) throw new CompetitiveDisplacementError(`${label} contains unknown fields: ${unknownKeys.join(', ')}`)
}

function strictArray<T>(value: unknown, label: string): asserts value is T[] {
  if (!Array.isArray(value)) throw new CompetitiveDisplacementError(`${label} must be an array`)
  for (const key of Object.keys(value)) {
    const index = /^(0|[1-9]\d*)$/.test(key) ? Number(key) : Number.NaN
    if (!Number.isSafeInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
      throw new CompetitiveDisplacementError(`${label} contains an unexpected enumerable property: ${key}`)
    }
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) throw new CompetitiveDisplacementError(`${label} must be a dense array`)
  }
}

function references(ids: readonly string[], label: string, evidenceById: ReadonlyMap<string, CompetitiveDisplacementEvidence>): string[] {
  strictArray<string>(ids, label)
  const refs = uniqueSorted(ids.map((id) => requiredText(id, label)))
  for (const ref of refs) if (!evidenceById.has(ref)) throw new CompetitiveDisplacementError(`${label} references missing evidence: ${ref}`)
  return refs
}
function factEvidenceRefs(fact: CompetitiveDisplacementFact): string[] {
  return uniqueSorted([
    ...fact.evidenceRefs,
    ...('derivation' in fact ? fact.derivation?.inputEvidenceRefs ?? [] : []),
    ...('contradiction' in fact ? fact.contradiction?.evidenceRefs ?? [] : []),
  ])
}
function resolved(fact: CompetitiveDisplacementFact): boolean { return fact.state === 'OBSERVED' || fact.state === 'INFERRED' }
function hasIncompatibleMeasurement(criterion: NormalizedCriterion): boolean {
  if (criterion.rule !== 'HIGHER_IS_BETTER' && criterion.rule !== 'LOWER_IS_BETTER' && criterion.rule !== 'RANGE_COVERAGE') return false
  const seller = criterion.seller.fact
  const incumbent = criterion.incumbent.fact
  return ('unit' in seller && 'unit' in incumbent && seller.unit !== incumbent.unit)
    || ('basis' in seller && 'basis' in incumbent && seller.basis !== incumbent.basis)
}
function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new CompetitiveDisplacementError(`${label} must be a non-empty string`)
  const normalized = value.trim()
  if (!normalized) throw new CompetitiveDisplacementError(`${label} is required`)
  return normalized
}
function fingerprint(value: string, label: string): string { const normalized = requiredText(value, label); if (!/^[a-f0-9]{64}$/.test(normalized)) throw new CompetitiveDisplacementError(`${label} must be a lowercase SHA-256 fingerprint`); return normalized }
function dateTime(value: unknown, label: string): Date {
  if (typeof value !== 'string') throw new CompetitiveDisplacementError(`${label} must be an ISO timestamp with an offset`)
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) throw new CompetitiveDisplacementError(`${label} must be an ISO timestamp with an offset`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  const offset = match[8]!
  const offsetHour = offset === 'Z' ? 0 : Number(offset.slice(1, 3))
  const offsetMinute = offset === 'Z' ? 0 : Number(offset.slice(4, 6))
  if (!daysInMonth || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) {
    throw new CompetitiveDisplacementError(`${label} must be an ISO timestamp with an offset`)
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new CompetitiveDisplacementError(`${label} must be an ISO timestamp with an offset`)
  return date
}
function uniqueSorted(values: readonly string[]): string[] { return [...new Set(values)].sort(codeUnitCompare) }
function codeUnitCompare(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }
function minimum(values: number[]): number { return Math.min(...values) }
function sha256(value: string): string { return createHash('sha256').update(value).digest('hex') }
function canonicalJson(value: unknown): string { return JSON.stringify(canonicalValue(value)) }
function canonicalValue(value: unknown): unknown { if (Array.isArray(value)) return value.map(canonicalValue); if (!value || typeof value !== 'object') return value; const record = value as Record<string, unknown>; return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])])) }
