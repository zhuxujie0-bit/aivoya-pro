import { z } from 'zod'
const text = z.string().trim().min(1).max(500)
const texts = z.array(text).max(1_000)
export const productTaxonomyEntrySchema = z.object({
  id: text, canonicalName: text, aliases: texts, synonyms: texts, modelNumbers: texts,
  familyIds: texts, applications: texts, hsCodes: z.array(z.string().regex(/^\d{2,10}$/)),
  relationships: z.array(z.object({ type: z.enum(['COMPONENT_OF', 'FINAL_PRODUCT_FOR', 'RELATED_PRODUCT']), targetProductId: text }).strict()),
}).strict()
export const productTaxonomySchema = z.object({ version: text, entries: z.array(productTaxonomyEntrySchema).min(1).max(100_000) }).strict()
export const productNormalizationResultSchema = z.object({
  taxonomyVersion: text, taxonomyFingerprint: z.string().regex(/^[a-f0-9]{64}$/), inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  normalizedInput: text, status: z.enum(['MATCHED', 'AMBIGUOUS', 'UNMATCHED']),
  candidates: z.array(z.object({ productId: text, canonicalName: text, matchTypes: z.array(z.enum(['CANONICAL_NAME', 'ALIAS', 'SYNONYM', 'MODEL_NUMBER', 'HS_CODE'])).min(1), matchedValues: texts, familyIds: texts, applications: texts, hsCodeCandidates: z.array(z.string().regex(/^\d{2,10}$/)), relationships: productTaxonomyEntrySchema.shape.relationships }).strict()),
}).strict()
export type ProductTaxonomy = z.infer<typeof productTaxonomySchema>
export type ProductNormalizationResult = z.infer<typeof productNormalizationResultSchema>
