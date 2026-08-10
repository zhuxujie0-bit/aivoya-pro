import { z } from 'zod'

const nonEmptyStringSchema = z.string().trim().min(1).max(1_000)
const scopedIdSchema = z.string().trim().min(1).max(256)
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const dateTimeSchema = z.string().datetime({ offset: true })
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const confidenceSchema = z.number().finite().min(0).max(1)
const evidenceRefsSchema = z.array(scopedIdSchema).min(1).max(100)

export const rawTradeEvidenceSchema = z.object({
  schemaVersion: z.literal('trade-evidence/raw-v1'),
  id: z.string().regex(/^raw-trade:[a-f0-9]{64}$/),
  tenantId: scopedIdSchema,
  providerId: scopedIdSchema,
  providerRecordId: scopedIdSchema,
  payload: z.json(),
  payloadSha256: sha256Schema,
  retrievedAt: dateTimeSchema,
  observedAt: dateTimeSchema.optional(),
  sourceUri: z.string().url().max(2_000).optional(),
  license: nonEmptyStringSchema.optional(),
}).strict()

export const tradeProviderEntityIdSchema = z.object({
  providerId: scopedIdSchema,
  entityId: scopedIdSchema,
}).strict()

export const tradePartyReferenceSchema = z.object({
  canonicalCompanyId: scopedIdSchema.optional(),
  name: nonEmptyStringSchema.optional(),
  providerEntityIds: z.array(tradeProviderEntityIdSchema).max(100),
  country: z.string().trim().min(2).max(128).optional(),
}).strict().superRefine((party, context) => {
  if (!party.canonicalCompanyId && !party.name && party.providerEntityIds.length === 0) {
    context.addIssue({ code: 'custom', message: 'A trade party requires a canonical ID, name, or provider entity ID' })
  }
})

const deterministicDerivationSchema = z.object({
  ruleId: scopedIdSchema,
  inputEvidenceRefs: evidenceRefsSchema,
}).strict()

export const canonicalTradeMeasurementSchema = z.object({
  value: z.number().finite().nonnegative(),
  unit: z.string().trim().min(1).max(64),
  assessment: z.enum(['OBSERVED', 'INFERRED']),
  confidence: confidenceSchema,
  evidenceRefs: evidenceRefsSchema,
  derivation: deterministicDerivationSchema.optional(),
}).strict().superRefine((measure, context) => {
  if (measure.assessment === 'INFERRED' && !measure.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED measures require deterministic derivation metadata' })
  }
  if (measure.assessment === 'OBSERVED' && measure.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'OBSERVED measures cannot carry inferred derivation metadata' })
  }
})

export const canonicalTradeMonetaryValueSchema = z.object({
  amount: z.number().finite().nonnegative(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  assessment: z.enum(['OBSERVED', 'INFERRED']),
  confidence: confidenceSchema,
  evidenceRefs: evidenceRefsSchema,
  derivation: deterministicDerivationSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.assessment === 'INFERRED' && !value.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED monetary values require deterministic derivation metadata' })
  }
  if (value.assessment === 'OBSERVED' && value.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'OBSERVED monetary values cannot carry inferred derivation metadata' })
  }
})

export const canonicalTradeShipmentEvidenceSchema = z.object({
  schemaVersion: z.literal('trade-evidence/canonical-shipment-v1'),
  id: z.string().regex(/^trade-shipment:[a-f0-9]{64}$/),
  fingerprint: sha256Schema,
  tenantId: scopedIdSchema,
  buyer: tradePartyReferenceSchema,
  supplier: tradePartyReferenceSchema,
  shipment: z.object({
    providerShipmentId: scopedIdSchema,
    shipmentDate: dateSchema,
    billOfLadingNumber: scopedIdSchema.optional(),
  }).strict(),
  product: z.object({
    rawDescription: nonEmptyStringSchema,
    normalizedProductId: scopedIdSchema.optional(),
    normalizedFamilyId: scopedIdSchema.optional(),
    hsCode: z.string().trim().regex(/^\d{2,10}$/).optional(),
  }).strict(),
  quantity: canonicalTradeMeasurementSchema.optional(),
  weight: canonicalTradeMeasurementSchema.optional(),
  monetaryValue: canonicalTradeMonetaryValueSchema.optional(),
  route: z.object({
    originCountry: z.string().trim().min(2).max(128).optional(),
    destinationCountry: z.string().trim().min(2).max(128).optional(),
    portOfLoading: nonEmptyStringSchema.optional(),
    portOfDischarge: nonEmptyStringSchema.optional(),
  }).strict(),
  source: z.object({
    rawEvidenceId: z.string().regex(/^raw-trade:[a-f0-9]{64}$/),
    providerId: scopedIdSchema,
    providerRecordId: scopedIdSchema,
    retrievedAt: dateTimeSchema,
    observedAt: dateTimeSchema.optional(),
  }).strict(),
  confidence: confidenceSchema,
  provenance: z.object({
    normalizationVersion: scopedIdSchema,
    evidenceRefs: evidenceRefsSchema,
  }).strict(),
}).strict().superRefine((shipment, context) => {
  if (shipment.source.providerRecordId !== shipment.shipment.providerShipmentId) {
    context.addIssue({
      code: 'custom',
      path: ['source', 'providerRecordId'],
      message: 'Source and shipment provider record IDs must agree',
    })
  }
  if (!shipment.provenance.evidenceRefs.includes(shipment.source.rawEvidenceId)) {
    context.addIssue({
      code: 'custom',
      path: ['provenance', 'evidenceRefs'],
      message: 'Canonical provenance must reference its raw trade evidence',
    })
  }
})

export type RawTradeEvidence = z.infer<typeof rawTradeEvidenceSchema>
export type TradePartyReference = z.infer<typeof tradePartyReferenceSchema>
export type CanonicalTradeMeasurement = z.infer<typeof canonicalTradeMeasurementSchema>
export type CanonicalTradeShipmentEvidence = z.infer<typeof canonicalTradeShipmentEvidenceSchema>
