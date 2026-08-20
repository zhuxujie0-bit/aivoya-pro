import { z } from 'zod'

const providerIdSchema = z.string().trim().min(1).max(256)
const requestFingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/)

export const searchIntentV1Schema = z.object({
  version: z.literal('v1'),
  rawQuery: z.string().trim().min(1).max(500),
  productTerms: z.array(z.string().trim().min(1)).min(1).max(12),
  businessTypes: z.array(z.string().trim().min(1)).max(12),
  location: z.object({
    city: z.string().trim().min(1).optional(),
    region: z.string().trim().min(1).optional(),
    country: z.string().trim().min(2).optional(),
  }).strict().optional(),
  buyerTypes: z.array(z.string().trim().min(1)).max(8),
  contactRoles: z.array(z.string().trim().min(1)).max(12),
  radiusMiles: z.number().int().positive().max(250).optional(),
  requestedDisplayLimit: z.number().int().min(1).max(100),
  sourcePolicy: z.literal('all_enabled_required'),
}).strict()

const providerSearchRequestSchema = z.object({
  providerId: providerIdSchema,
  requestFingerprint: requestFingerprintSchema,
}).strict()

export const providerSearchPlanSchema = z.object({
  intent: searchIntentV1Schema,
  requests: z.array(providerSearchRequestSchema).min(1).max(100),
}).strict().superRefine((plan, context) => {
  const providerIds = new Set<string>()
  for (const [index, request] of plan.requests.entries()) {
    if (providerIds.has(request.providerId)) {
      context.addIssue({
        code: 'custom',
        path: ['requests', index, 'providerId'],
        message: 'Each provider may have only one search request',
      })
    }
    providerIds.add(request.providerId)
  }
})

export const tradeActivitySnapshotSchema = z.object({
  companyId: z.string().uuid(),
  evaluatedAt: z.string().datetime({ offset: true }),
  lastRelevantShipmentAt: z.string().date().optional(),
  shipmentsLast30Days: z.number().int().nonnegative().optional(),
  shipmentsLast90Days: z.number().int().nonnegative().optional(),
  shipmentsPrior90Days: z.number().int().nonnegative().optional(),
  trend: z.enum(['increasing', 'stable', 'declining', 'unknown']),
  activeBuyingIntent: z.literal('UNKNOWN'),
  confidence: z.number().min(0).max(1),
  evidenceRefs: z.array(z.string().min(1)),
  gaps: z.array(z.string()),
}).strict()

export type SearchIntentV1 = z.infer<typeof searchIntentV1Schema>
export type ProviderSearchPlan = z.infer<typeof providerSearchPlanSchema>
export type TradeActivitySnapshot = z.infer<typeof tradeActivitySnapshotSchema>
