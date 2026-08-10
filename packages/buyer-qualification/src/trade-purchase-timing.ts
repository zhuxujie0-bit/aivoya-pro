import { createHash } from 'node:crypto'

import {
  TRADE_PURCHASE_TIMING_SIGNAL_KEYS,
  tradePurchaseTimingPolicySchema,
  tradePurchaseTimingResultSchema,
  tradeRelationshipTimelineSchema,
  type TradePurchaseTimingPolicy,
  type TradePurchaseTimingResult,
  type TradePurchaseTimingSignal,
  type TradeRelationshipTimeline,
} from '@aivoya/contracts'

export const DEFAULT_TRADE_PURCHASE_TIMING_POLICY: TradePurchaseTimingPolicy = {
  version: 'trade-purchase-timing-policy/v1',
  recentImportDays: 180,
  recurringShipmentCount: 2,
  changeRatioThreshold: 0.2,
  highConcentrationThreshold: 0.6,
  expectedWindowLeadFraction: 0.5,
  overdueCadenceMultiplier: 1.5,
  chinaCountryAliases: ['china', 'cn', 'people\'s republic of china'],
}

const TRADE_PURCHASE_TIMING_MODEL_VERSION = 'trade-purchase-timing/v1' as const

export interface DeriveTradePurchaseTimingSignalsInput {
  current: TradeRelationshipTimeline
  baseline?: TradeRelationshipTimeline
  policy: TradePurchaseTimingPolicy
}

export class TradePurchaseTimingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TradePurchaseTimingError'
  }
}

export function deriveTradePurchaseTimingSignals(
  input: DeriveTradePurchaseTimingSignalsInput,
): TradePurchaseTimingResult {
  const current = tradeRelationshipTimelineSchema.parse(input.current)
  const baseline = input.baseline ? tradeRelationshipTimelineSchema.parse(input.baseline) : undefined
  const policy = tradePurchaseTimingPolicySchema.parse(input.policy)
  if (baseline && (baseline.tenantId !== current.tenantId || baseline.buyerKey !== current.buyerKey)) {
    throw new TradePurchaseTimingError('Current and baseline timelines must have the same tenant and buyer scope')
  }
  const warnings: string[] = []
  const comparable = baseline && nonOverlapping(baseline, current)
  if (baseline && !comparable) warnings.push('Baseline and current observation windows overlap or lack boundaries; comparison signals remain UNKNOWN.')
  const currentRefs = current.observation.evidenceRefs
  const comparisonRefs = comparable ? uniqueSorted([...baseline.observation.evidenceRefs, ...currentRefs]) : []
  const signals = new Map<string, TradePurchaseTimingSignal>()
  const put = (signal: TradePurchaseTimingSignal) => signals.set(signal.key, signal)

  put(recencySignal(current, policy))
  put(currentRefs.length ? conclusion('RECURRING_RELEVANT_IMPORT',
    current.observation.shipmentCount >= policy.recurringShipmentCount && current.observation.distinctShipmentDates >= 2,
    currentRefs, 'Recurring activity uses explicit shipment and distinct-date counts.', {
      shipmentCount: current.observation.shipmentCount, threshold: policy.recurringShipmentCount,
    }) : unknown('RECURRING_RELEVANT_IMPORT', 'No current shipment evidence is available.'))

  const currentRate = current.observation.averageShipmentsPer30Days
  const baselineRate = comparable ? baseline.observation.averageShipmentsPer30Days : null
  const rateDelta = currentRate != null && baselineRate != null && baselineRate > 0 ? (currentRate - baselineRate) / baselineRate : null
  put(rateDelta == null ? unknown('PURCHASE_ACCELERATION', 'A non-overlapping baseline with comparable rates is required.')
    : conclusion('PURCHASE_ACCELERATION', rateDelta >= policy.changeRatioThreshold, comparisonRefs,
      'Acceleration compares observed shipments per 30 days across non-overlapping windows.', { rateDelta }))
  put(rateDelta == null ? unknown('PURCHASE_DECELERATION', 'A non-overlapping baseline with comparable rates is required.')
    : conclusion('PURCHASE_DECELERATION', rateDelta <= -policy.changeRatioThreshold, comparisonRefs,
      'Deceleration compares observed shipments per 30 days across non-overlapping windows.', { rateDelta }))

  const baselineSupplierKeys = new Set(comparable ? baseline.suppliers.map((item) => item.supplierKey) : [])
  const newSuppliers = comparable ? current.suppliers.filter((item) => !baselineSupplierKeys.has(item.supplierKey)) : []
  put(!comparable ? unknown('NEW_SUPPLIER_ADDED', 'A non-overlapping baseline is required.')
    : conclusion('NEW_SUPPLIER_ADDED', newSuppliers.length > 0, comparisonRefs,
      'Detected means first observed in the current comparison window, not a confirmed commercial relationship start.',
      { observedNewSupplierCount: newSuppliers.length }))
  put(unknown('SUPPLIER_DROPPED', 'Absence from an observed window is insufficient to confirm a supplier was dropped.',
    comparable ? comparisonRefs : []))

  const incumbent = comparable ? [...baseline.suppliers].sort((a, b) => b.shipmentShare - a.shipmentShare || a.supplierKey.localeCompare(b.supplierKey))[0] : undefined
  const currentIncumbent = incumbent ? current.suppliers.find((item) => item.supplierKey === incumbent.supplierKey) : undefined
  const shareDelta = incumbent && currentIncumbent ? currentIncumbent.shipmentShare - incumbent.shipmentShare : null
  put(shareDelta == null ? unknown('INCUMBENT_SHARE_DECLINING', 'Comparable incumbent share evidence is unavailable.')
    : conclusion('INCUMBENT_SHARE_DECLINING', shareDelta <= -policy.changeRatioThreshold, comparisonRefs,
      'Incumbent share uses shipment counts only.', { shareDelta, incumbent: incumbent!.supplierKey }))

  put(currentRefs.length ? conclusion('SUPPLIER_CONCENTRATION_HIGH',
    current.supplierConcentration.topSupplierShare >= policy.highConcentrationThreshold, currentRefs,
    'Concentration uses the explicitly labeled shipment-count basis.', {
      topSupplierShare: current.supplierConcentration.topSupplierShare,
      threshold: policy.highConcentrationThreshold,
    }) : unknown('SUPPLIER_CONCENTRATION_HIGH', 'No current supplier evidence is available.'))
  put(!comparable ? unknown('SUPPLIER_DIVERSIFICATION', 'A non-overlapping baseline is required.')
    : conclusion('SUPPLIER_DIVERSIFICATION', current.suppliers.length > baseline.suppliers.length, comparisonRefs,
      'Diversification compares observed supplier counts across non-overlapping windows.', {
        baselineSupplierCount: baseline.suppliers.length, currentSupplierCount: current.suppliers.length,
      }))

  const currentCountries = new Set(current.sourcingCountryHistory.map((item) => normalize(item.country)))
  const baselineCountries = new Set(comparable ? baseline.sourcingCountryHistory.map((item) => normalize(item.country)) : [])
  const countriesChanged = comparable && !setEqual(currentCountries, baselineCountries)
  put(!comparable || !currentCountries.size || !baselineCountries.size
    ? unknown('SOURCE_COUNTRY_CHANGED', 'Both non-overlapping windows require sourcing-country evidence.')
    : conclusion('SOURCE_COUNTRY_CHANGED', Boolean(countriesChanged), comparisonRefs,
      'Country change compares observed sourcing-country sets.', { currentCountryCount: currentCountries.size }))

  const chinaAliases = new Set(policy.chinaCountryAliases.map(normalize))
  const currentChina = [...currentCountries].some((country) => chinaAliases.has(country))
  const baselineChina = [...baselineCountries].some((country) => chinaAliases.has(country))
  put(!comparable ? unknown('FIRST_CHINA_SOURCE', 'A non-overlapping baseline is required.')
    : conclusion('FIRST_CHINA_SOURCE', currentChina && !baselineChina, comparisonRefs,
      'Detected means China first appears in the compared evidence windows.', {}))
  const currentChinaShare = countryShare(current, chinaAliases)
  const baselineChinaShare = comparable ? countryShare(baseline, chinaAliases) : null
  const chinaDelta = currentChinaShare != null && baselineChinaShare != null ? currentChinaShare - baselineChinaShare : null
  put(chinaDelta == null ? unknown('CHINA_SOURCING_EXPANDING', 'Comparable China shipment-count shares are unavailable.')
    : conclusion('CHINA_SOURCING_EXPANDING', chinaDelta >= policy.changeRatioThreshold, comparisonRefs,
      'China expansion uses shipment-count share, not spend or volume.', { chinaShareDelta: chinaDelta }))

  for (const cadenceSignal of cadenceSignals(current, policy)) put(cadenceSignal)

  const orderedSignals = TRADE_PURCHASE_TIMING_SIGNAL_KEYS.map((key) => signals.get(key)!)
  const modelFingerprint = sha256(canonicalJson({ modelVersion: TRADE_PURCHASE_TIMING_MODEL_VERSION, policy }))
  const canonicalInput = {
    modelVersion: TRADE_PURCHASE_TIMING_MODEL_VERSION,
    currentTimelineFingerprint: current.fingerprint,
    ...(baseline ? { baselineTimelineFingerprint: baseline.fingerprint } : {}),
    policy,
    evaluatedAt: current.evaluatedAt,
  }
  return tradePurchaseTimingResultSchema.parse({
    modelVersion: TRADE_PURCHASE_TIMING_MODEL_VERSION, modelFingerprint,
    tenantId: current.tenantId, buyerKey: current.buyerKey, evaluatedAt: current.evaluatedAt,
    currentTimelineFingerprint: current.fingerprint,
    ...(baseline ? { baselineTimelineFingerprint: baseline.fingerprint } : {}),
    inputFingerprint: sha256(canonicalJson(canonicalInput)), signals: orderedSignals, warnings,
  })
}

function recencySignal(timeline: TradeRelationshipTimeline, policy: TradePurchaseTimingPolicy): TradePurchaseTimingSignal {
  const last = timeline.observation.lastObservedPurchaseDate
  if (!last || !timeline.observation.evidenceRefs.length) return unknown('RECENT_RELEVANT_IMPORT', 'No current shipment evidence is available.')
  const days = daysBetween(last, timeline.evaluatedAt.slice(0, 10))
  return conclusion('RECENT_RELEVANT_IMPORT', days <= policy.recentImportDays, timeline.observation.evidenceRefs,
    'Recency uses the caller-bound timeline evaluation timestamp.', { daysSinceLastObservedShipment: days })
}

function cadenceSignals(timeline: TradeRelationshipTimeline, policy: TradePurchaseTimingPolicy): TradePurchaseTimingSignal[] {
  const cadence = timeline.observation.medianCadenceDays
  const last = timeline.observation.lastObservedPurchaseDate
  const refs = timeline.observation.evidenceRefs
  if (cadence == null || !last || !refs.length) return [
    unknown('EXPECTED_PURCHASE_WINDOW_APPROACHING', 'Historical cadence is unavailable.'),
    unknown('PURCHASE_OVERDUE_VS_HISTORICAL_CADENCE', 'Historical cadence is unavailable.'),
  ]
  const elapsed = daysBetween(last, timeline.evaluatedAt.slice(0, 10))
  const untilExpected = cadence - elapsed
  return [
    conclusion('EXPECTED_PURCHASE_WINDOW_APPROACHING', untilExpected >= 0 && untilExpected <= cadence * policy.expectedWindowLeadFraction,
      refs, 'Expected window is a cadence estimate, not purchase intent.', { daysUntilExpected: untilExpected, medianCadenceDays: cadence }),
    conclusion('PURCHASE_OVERDUE_VS_HISTORICAL_CADENCE', elapsed > cadence * policy.overdueCadenceMultiplier,
      refs, 'Overdue compares elapsed time with observed median cadence.', { elapsedDays: elapsed, medianCadenceDays: cadence }),
  ]
}

function conclusion(key: TradePurchaseTimingSignal['key'], detected: boolean, refs: string[], reason: string, metrics: TradePurchaseTimingSignal['metrics']): TradePurchaseTimingSignal {
  return { key, status: detected ? 'DETECTED' : 'NOT_DETECTED', evidenceRefs: uniqueSorted(refs), reason, metrics }
}
function unknown(key: TradePurchaseTimingSignal['key'], reason: string, refs: string[] = []): TradePurchaseTimingSignal {
  return { key, status: 'UNKNOWN', evidenceRefs: uniqueSorted(refs), reason, metrics: {} }
}
function nonOverlapping(baseline: TradeRelationshipTimeline, current: TradeRelationshipTimeline): boolean {
  return Boolean(baseline.observation.lastObservedPurchaseDate && current.observation.firstObservedPurchaseDate
    && baseline.observation.lastObservedPurchaseDate < current.observation.firstObservedPurchaseDate)
}
function countryShare(timeline: TradeRelationshipTimeline, aliases: Set<string>): number | null {
  if (!timeline.observation.shipmentCount) return null
  return timeline.sourcingCountryHistory.filter((item) => aliases.has(normalize(item.country)))
    .reduce((sum, item) => sum + item.shipmentCount, 0) / timeline.observation.shipmentCount
}
function daysBetween(first: string, last: string): number { return Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000) }
function normalize(value: string): string { return value.normalize('NFKC').trim().toLowerCase() }
function setEqual(left: Set<string>, right: Set<string>): boolean { return left.size === right.size && [...left].every((item) => right.has(item)) }
function uniqueSorted(values: string[]): string[] { return [...new Set(values)].sort() }
function sha256(value: string): string { return createHash('sha256').update(value).digest('hex') }
function canonicalJson(value: unknown): string { return JSON.stringify(canonicalValue(value)) }
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
