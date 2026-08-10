import { z } from 'zod'

export const TRADE_PURCHASE_TIMING_SIGNAL_KEYS = [
  'RECENT_RELEVANT_IMPORT', 'RECURRING_RELEVANT_IMPORT', 'PURCHASE_ACCELERATION',
  'PURCHASE_DECELERATION', 'NEW_SUPPLIER_ADDED', 'SUPPLIER_DROPPED',
  'INCUMBENT_SHARE_DECLINING', 'SUPPLIER_CONCENTRATION_HIGH', 'SUPPLIER_DIVERSIFICATION',
  'SOURCE_COUNTRY_CHANGED', 'FIRST_CHINA_SOURCE', 'CHINA_SOURCING_EXPANDING',
  'EXPECTED_PURCHASE_WINDOW_APPROACHING', 'PURCHASE_OVERDUE_VS_HISTORICAL_CADENCE',
] as const

const id = z.string().trim().min(1).max(256)
const ratio = z.number().finite().min(0).max(1)

export const tradePurchaseTimingSignalSchema = z.object({
  key: z.enum(TRADE_PURCHASE_TIMING_SIGNAL_KEYS),
  status: z.enum(['DETECTED', 'NOT_DETECTED', 'UNKNOWN']),
  evidenceRefs: z.array(id).max(100_000),
  reason: z.string().trim().min(1).max(1_000),
  metrics: z.record(z.string(), z.union([z.string(), z.number().finite(), z.boolean(), z.null()])),
}).strict().superRefine((signal, context) => {
  if (signal.status !== 'UNKNOWN' && signal.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Detected and not-detected signals require evidence' })
  }
})

export const tradePurchaseTimingPolicySchema = z.object({
  version: z.string().trim().min(1).max(128),
  recentImportDays: z.number().int().positive(),
  recurringShipmentCount: z.number().int().positive(),
  changeRatioThreshold: ratio,
  highConcentrationThreshold: ratio,
  expectedWindowLeadFraction: ratio,
  overdueCadenceMultiplier: z.number().finite().positive(),
  chinaCountryAliases: z.array(z.string().trim().min(1)).min(1),
}).strict()

export const tradePurchaseTimingResultSchema = z.object({
  modelVersion: z.literal('trade-purchase-timing/v1'),
  modelFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  tenantId: id,
  buyerKey: id,
  evaluatedAt: z.string().datetime({ offset: true }),
  currentTimelineFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  baselineTimelineFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  signals: z.array(tradePurchaseTimingSignalSchema).length(TRADE_PURCHASE_TIMING_SIGNAL_KEYS.length),
  warnings: z.array(z.string().trim().min(1).max(1_000)),
}).strict().superRefine((result, context) => {
  if (new Set(result.signals.map((signal) => signal.key)).size !== TRADE_PURCHASE_TIMING_SIGNAL_KEYS.length) {
    context.addIssue({ code: 'custom', path: ['signals'], message: 'Every timing signal must occur exactly once' })
  }
})

export type TradePurchaseTimingPolicy = z.infer<typeof tradePurchaseTimingPolicySchema>
export type TradePurchaseTimingSignal = z.infer<typeof tradePurchaseTimingSignalSchema>
export type TradePurchaseTimingResult = z.infer<typeof tradePurchaseTimingResultSchema>
