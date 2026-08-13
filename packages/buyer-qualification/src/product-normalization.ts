import { createHash } from 'node:crypto'
import { productNormalizationResultSchema, productTaxonomySchema, type ProductNormalizationResult, type ProductTaxonomy } from '@aivoya/contracts'

export class ProductTaxonomyError extends Error { constructor(message: string) { super(message); this.name = 'ProductTaxonomyError' } }
export interface ProductNormalizationInput { rawDescription: string; modelNumber?: string; hsCode?: string }

export function normalizeProduct(input: ProductNormalizationInput, rawTaxonomy: ProductTaxonomy): ProductNormalizationResult {
  const parsed = productTaxonomySchema.parse(rawTaxonomy)
  const taxonomy = canonicalTaxonomy(parsed)
  const ids = new Set(taxonomy.entries.map((entry) => entry.id))
  for (const entry of taxonomy.entries) for (const relation of entry.relationships) if (!ids.has(relation.targetProductId)) throw new ProductTaxonomyError(`Unknown relationship target: ${relation.targetProductId}`)
  const normalizedInput = normalize(input.rawDescription)
  if (!normalizedInput) throw new ProductTaxonomyError('rawDescription is required')
  const model = input.modelNumber ? normalize(input.modelNumber) : undefined
  const hs = input.hsCode?.trim()
  const candidates = taxonomy.entries.flatMap((entry) => {
    const matches: Array<{ type: 'CANONICAL_NAME'|'ALIAS'|'SYNONYM'|'MODEL_NUMBER'|'HS_CODE'; value: string }> = []
    if (normalize(entry.canonicalName) === normalizedInput) matches.push({ type: 'CANONICAL_NAME', value: entry.canonicalName })
    for (const value of entry.aliases) if (normalize(value) === normalizedInput) matches.push({ type: 'ALIAS', value })
    for (const value of entry.synonyms) if (normalize(value) === normalizedInput) matches.push({ type: 'SYNONYM', value })
    for (const value of entry.modelNumbers) if (model && normalize(value) === model) matches.push({ type: 'MODEL_NUMBER', value })
    for (const value of entry.hsCodes) if (hs && value === hs) matches.push({ type: 'HS_CODE', value })
    return matches.length ? [{ productId: entry.id, canonicalName: entry.canonicalName, matchTypes: [...new Set(matches.map((item) => item.type))], matchedValues: [...new Set(matches.map((item) => item.value))].sort(), familyIds: entry.familyIds, applications: entry.applications, hsCodeCandidates: entry.hsCodes, relationships: entry.relationships }] : []
  }).sort((a, b) => b.matchTypes.length - a.matchTypes.length || a.productId.localeCompare(b.productId))
  const best = candidates[0]?.matchTypes.length ?? 0
  const tied = candidates.filter((candidate) => candidate.matchTypes.length === best).length
  const taxonomyFingerprint = sha(canonicalJson(taxonomy))
  return productNormalizationResultSchema.parse({ taxonomyVersion: taxonomy.version, taxonomyFingerprint,
    inputFingerprint: sha(canonicalJson({ normalizedInput, model, hs, taxonomyFingerprint })), normalizedInput,
    status: !candidates.length ? 'UNMATCHED' : tied > 1 ? 'AMBIGUOUS' : 'MATCHED', candidates })
}

function canonicalTaxonomy(value: ProductTaxonomy): ProductTaxonomy {
  const sets = (xs: string[]) => [...new Set(xs.map((x) => x.normalize('NFKC').trim()))].sort()
  return { version: value.version.trim(), entries: value.entries.map((e) => ({ ...e, id: e.id.trim(), canonicalName: e.canonicalName.normalize('NFKC').trim(), aliases: sets(e.aliases), synonyms: sets(e.synonyms), modelNumbers: sets(e.modelNumbers), familyIds: sets(e.familyIds), applications: sets(e.applications), hsCodes: sets(e.hsCodes), relationships: [...e.relationships].sort((a,b) => a.type.localeCompare(b.type)||a.targetProductId.localeCompare(b.targetProductId)) })).sort((a,b)=>a.id.localeCompare(b.id)) }
}
function normalize(value: string): string { return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replaceAll(/\s+/g, ' ') }
function sha(value: string): string { return createHash('sha256').update(value).digest('hex') }
function canonicalJson(value: unknown): string { return JSON.stringify(canonical(value)) }
function canonical(value: unknown): unknown { if (Array.isArray(value)) return value.map(canonical); if (!value || typeof value !== 'object') return value; const r=value as Record<string,unknown>; return Object.fromEntries(Object.keys(r).sort().map(k=>[k,canonical(r[k])])) }
