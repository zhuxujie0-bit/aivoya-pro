import { describe, expect, it } from 'vitest'
import { productTaxonomySchema, productNormalizationResultSchema } from '../index.js'

describe('product taxonomy contracts', () => {
  it('represents aliases, models, families, applications, HS codes, and typed relationships', () => {
    expect(productTaxonomySchema.parse({
      version: 'taxonomy/v1', entries: [{ id: 'bearing-1', canonicalName: 'Angular contact bearing',
        aliases: ['AC bearing'], synonyms: ['angular bearing'], modelNumbers: ['7205'],
        familyIds: ['bearings'], applications: ['machine spindle'], hsCodes: ['848210'],
        relationships: [{ type: 'COMPONENT_OF', targetProductId: 'spindle-1' }] },
      { id: 'spindle-1', canonicalName: 'Machine spindle', aliases: [], synonyms: [], modelNumbers: [], familyIds: ['spindles'], applications: ['machining'], hsCodes: [], relationships: [] }],
    }).entries).toHaveLength(2)
  })
  it('keeps unmatched normalization explicit', () => {
    expect(productNormalizationResultSchema.parse({ taxonomyVersion: 'v1', taxonomyFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64), normalizedInput: 'unknown', candidates: [], status: 'UNMATCHED' }).status).toBe('UNMATCHED')
  })
})
