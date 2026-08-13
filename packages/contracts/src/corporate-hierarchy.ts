import { z } from 'zod'
export const CORPORATE_RELATIONSHIP_TYPES=['PARENT_OF','DBA_OF','BRAND_OF','IMPORTER_OF_RECORD_FOR','OPERATING_COMPANY_FOR','LOGISTICS_INTERMEDIARY_FOR'] as const
const id=z.string().trim().min(1)
export const corporateHierarchyGraphSchema=z.object({
  modelVersion:z.literal('corporate-hierarchy/explicit-v1'),modelFingerprint:z.string().regex(/^[a-f0-9]{64}$/),inputFingerprint:z.string().regex(/^[a-f0-9]{64}$/),tenantId:id,evaluatedAt:z.string().datetime({offset:true}),
  entities:z.array(z.object({id,canonicalName:id,aliases:z.array(id)}).strict()),
  relationships:z.array(z.object({fromCompanyId:id,toCompanyId:id,type:z.enum(CORPORATE_RELATIONSHIP_TYPES),state:z.enum(['OBSERVED','CONTRADICTED','STALE']),confidence:z.number().min(0).max(1),evidenceRefs:z.array(id).min(1),reason:id}).strict()),
  trueBuyerCompanyId:z.null(),warnings:z.array(z.string()),
}).strict()
export type CorporateHierarchyGraph=z.infer<typeof corporateHierarchyGraphSchema>
