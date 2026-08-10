import { describe, expect, it } from 'vitest'
import { normalizeProduct, ProductTaxonomyError } from './product-normalization.js'

const taxonomy = { version: 'taxonomy/v1', entries: [
  { id: 'bearing', canonicalName: 'Angular Contact Bearing', aliases: ['AC bearing'], synonyms: ['angular bearing'], modelNumbers: ['7205'], familyIds: ['bearings'], applications: ['machine spindle'], hsCodes: ['848210'], relationships: [{ type: 'COMPONENT_OF' as const, targetProductId: 'spindle' }] },
  { id: 'spindle', canonicalName: 'Machine Spindle', aliases: [], synonyms: [], modelNumbers: [], familyIds: ['spindles'], applications: ['machining'], hsCodes: [], relationships: [] },
] }

describe('deterministic product normalization', () => {
  it('normalizes Unicode/case/spacing and explains exact alias, model, and HS matches', () => {
    const result = normalizeProduct({ rawDescription: '  ＡＣ   BEARING ', modelNumber: '7205', hsCode: '848210' }, taxonomy)
    expect(result.status).toBe('MATCHED')
    expect(result.candidates[0]).toMatchObject({ productId: 'bearing', matchTypes: ['ALIAS', 'MODEL_NUMBER', 'HS_CODE'], familyIds: ['bearings'], applications: ['machine spindle'] })
  })
  it('returns AMBIGUOUS rather than guessing when exact indexes collide', () => {
    const duplicate = { ...taxonomy, entries: [...taxonomy.entries, { ...taxonomy.entries[0]!, id: 'bearing-2', relationships: [] }] }
    expect(normalizeProduct({ rawDescription: 'AC bearing' }, duplicate).status).toBe('AMBIGUOUS')
  })
  it('returns UNMATCHED and validates relationship references', () => {
    expect(normalizeProduct({ rawDescription: 'unrelated widget' }, taxonomy).status).toBe('UNMATCHED')
    expect(() => normalizeProduct({ rawDescription: 'x' }, { ...taxonomy, entries: [{ ...taxonomy.entries[0]!, relationships: [{ type: 'COMPONENT_OF', targetProductId: 'missing' }] }] })).toThrow(ProductTaxonomyError)
  })
  it('is deterministic regardless of taxonomy entry and set-like field order', () => {
    const reversed = { ...taxonomy, entries: [...taxonomy.entries].reverse().map((entry) => ({ ...entry, aliases: [...entry.aliases].reverse() })) }
    expect(normalizeProduct({ rawDescription: 'AC bearing' }, reversed)).toEqual(normalizeProduct({ rawDescription: 'AC bearing' }, taxonomy))
  })
})
