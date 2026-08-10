import { z } from 'zod'

import { tradePartyReferenceSchema } from './trade-evidence.js'

const idSchema = z.string().trim().min(1).max(256)
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const dateTimeSchema = z.string().datetime({ offset: true })
const ratioSchema = z.number().finite().min(0).max(1)
const nonNegativeIntegerSchema = z.number().int().nonnegative()
const evidenceRefsSchema = z.array(idSchema).max(100_000)

const observationSchema = z.object({
  firstObservedPurchaseDate: dateSchema.nullable(),
  lastObservedPurchaseDate: dateSchema.nullable(),
  shipmentCount: nonNegativeIntegerSchema,
  distinctShipmentDates: nonNegativeIntegerSchema,
  averageShipmentsPer30Days: z.number().finite().nonnegative().nullable(),
  medianCadenceDays: z.number().finite().nonnegative().nullable(),
  evidenceRefs: evidenceRefsSchema,
}).strict().superRefine((observation, context) => {
  if (observation.shipmentCount > 0 && observation.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Observed relationship facts require shipment evidence' })
  }
  if (observation.shipmentCount > 0 && (!observation.firstObservedPurchaseDate || !observation.lastObservedPurchaseDate)) {
    context.addIssue({ code: 'custom', message: 'Observed shipments require first and last dates' })
  }
})

const supplierTimelineSchema = z.object({
  supplierKey: idSchema,
  supplier: tradePartyReferenceSchema,
  firstObservedShipmentDate: dateSchema,
  lastObservedShipmentDate: dateSchema,
  shipmentCount: z.number().int().positive(),
  observedTenureDays: nonNegativeIntegerSchema,
  shipmentShare: ratioSchema,
  sourcingCountries: z.array(z.string().trim().min(2).max(128)),
  productKeys: z.array(idSchema),
  evidenceRefs: z.array(idSchema).min(1),
}).strict()

const productTimelineSchema = z.object({
  productKey: idSchema,
  normalizedProductId: idSchema.optional(),
  normalizedFamilyId: idSchema.optional(),
  rawDescriptions: z.array(z.string().trim().min(1).max(1_000)).min(1),
  hsCodes: z.array(z.string().regex(/^\d{2,10}$/)),
  firstObservedShipmentDate: dateSchema,
  lastObservedShipmentDate: dateSchema,
  shipmentCount: z.number().int().positive(),
  evidenceRefs: z.array(idSchema).min(1),
}).strict()

const supplierEventSchema = z.object({
  type: z.enum([
    'SUPPLIER_FIRST_OBSERVED_IN_WINDOW',
    'SUPPLIER_INACTIVE_IN_OBSERVED_DATA',
  ]),
  supplierKey: idSchema,
  effectiveDate: dateSchema,
  evidenceRefs: z.array(idSchema).min(1),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const countryHistorySchema = z.object({
  country: z.string().trim().min(2).max(128),
  firstObservedShipmentDate: dateSchema,
  lastObservedShipmentDate: dateSchema,
  shipmentCount: z.number().int().positive(),
  evidenceRefs: z.array(idSchema).min(1),
}).strict()

export const tradeRelationshipTimelineSchema = z.object({
  schemaVersion: z.literal('trade-relationship-timeline/v1'),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  tenantId: idSchema,
  buyerKey: idSchema,
  evaluatedAt: dateTimeSchema,
  configuration: z.object({
    additionWindowDays: z.number().int().positive(),
    inactivityThresholdDays: z.number().int().positive(),
  }).strict(),
  observation: observationSchema,
  suppliers: z.array(supplierTimelineSchema),
  products: z.array(productTimelineSchema),
  supplierConcentration: z.object({
    basis: z.literal('SHIPMENT_COUNT'),
    topSupplierShare: ratioSchema,
    herfindahlIndex: ratioSchema,
  }).strict(),
  supplierEvents: z.array(supplierEventSchema),
  sourcingCountryHistory: z.array(countryHistorySchema),
  ignoredShipments: z.array(z.object({
    evidenceRef: idSchema,
    reason: z.enum([
      'AFTER_EVALUATION_SHIPMENT_DATE',
      'AFTER_EVALUATION_OBSERVATION',
      'AFTER_EVALUATION_RETRIEVAL',
    ]),
  }).strict()),
  warnings: z.array(z.string().trim().min(1).max(1_000)),
}).strict()

export type TradeRelationshipTimeline = z.infer<typeof tradeRelationshipTimelineSchema>
export type TradeSupplierTimeline = TradeRelationshipTimeline['suppliers'][number]
export type TradeProductTimeline = TradeRelationshipTimeline['products'][number]
