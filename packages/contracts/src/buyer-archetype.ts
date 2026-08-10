import { z } from 'zod'
export const BUYER_ARCHETYPES = ['IMPORTER','DISTRIBUTOR','WHOLESALER','MANUFACTURER','OEM','BRAND_OWNER','SYSTEM_INTEGRATOR','RETAILER','END_USER','BROKER','LOGISTICS_PROVIDER'] as const
export const buyerArchetypeSchema = z.enum(BUYER_ARCHETYPES)
export const buyerArchetypeAssessmentSchema = z.object({
  archetype: buyerArchetypeSchema, state: z.enum(['PRESENT','ABSENT','UNKNOWN','STALE','CONTRADICTED']),
  confidence: z.number().finite().min(0).max(1).nullable(), evidenceRefs: z.array(z.string().trim().min(1)), reason: z.string().trim().min(1),
}).strict().superRefine((value, context) => {
  if (value.state === 'UNKNOWN' && (value.confidence !== null || value.evidenceRefs.length)) context.addIssue({ code: 'custom', message: 'UNKNOWN has no confidence or evidence' })
  if (value.state !== 'UNKNOWN' && (!value.evidenceRefs.length || value.confidence === null)) context.addIssue({ code: 'custom', message: `${value.state} requires confidence and evidence` })
})
export const buyerArchetypeClassificationSchema = z.object({
  modelVersion: z.literal('buyer-archetype/explicit-v1'), modelFingerprint: z.string().regex(/^[a-f0-9]{64}$/), inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  tenantId: z.string().trim().min(1), companyId: z.string().trim().min(1), evaluatedAt: z.string().datetime({ offset: true }),
  presentArchetypes: z.array(buyerArchetypeSchema), assessments: z.array(buyerArchetypeAssessmentSchema).length(BUYER_ARCHETYPES.length), warnings: z.array(z.string()),
}).strict()
export type BuyerArchetype = z.infer<typeof buyerArchetypeSchema>
export type BuyerArchetypeClassification = z.infer<typeof buyerArchetypeClassificationSchema>
