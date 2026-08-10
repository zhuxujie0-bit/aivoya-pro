import { z } from 'zod'
export const PRODUCT_FIT_CRITERIA = ['PRODUCT_IDENTITY','HS_COMPATIBILITY','PRODUCT_FAMILY','APPLICATION','TECHNICAL_COMPATIBILITY','BUYER_ARCHETYPE'] as const
const score=z.number().finite().min(0).max(100), id=z.string().trim().min(1)
export const evidenceWeightedProductFitCriterionSchema=z.object({
  key:z.enum(PRODUCT_FIT_CRITERIA), weight:z.number().finite().positive(), state:z.enum(['OBSERVED','UNKNOWN','CONTRADICTED','STALE','NOT_APPLICABLE']),
  strength:score.nullable(), coverage:score, confidence:score, evidenceRefs:z.array(id), reason:z.string().trim().min(1),
}).strict().superRefine((v,c)=>{ if((v.state==='UNKNOWN'||v.state==='CONTRADICTED'||v.state==='STALE')&&v.strength!==null)c.addIssue({code:'custom',message:`${v.state} strength must be null`}); if(v.state==='OBSERVED'&&!v.evidenceRefs.length)c.addIssue({code:'custom',message:'OBSERVED requires evidence'}) })
export const evidenceWeightedProductFitResultSchema=z.object({
  modelVersion:z.literal('evidence-weighted-product-fit/v1'), modelFingerprint:z.string().regex(/^[a-f0-9]{64}$/), inputFingerprint:z.string().regex(/^[a-f0-9]{64}$/),
  tenantId:id, productId:id, companyId:id, evaluatedAt:z.string().datetime({offset:true}), qualificationStrength:score.nullable(), evidenceCoverage:score, evidenceConfidence:score,
  criteria:z.array(evidenceWeightedProductFitCriterionSchema).min(1), evidenceGaps:z.array(z.enum(PRODUCT_FIT_CRITERIA)), warnings:z.array(z.string()),
  hardMismatchCriteria:z.array(z.enum(PRODUCT_FIT_CRITERIA)),
}).strict()
export type EvidenceWeightedProductFitResult=z.infer<typeof evidenceWeightedProductFitResultSchema>
