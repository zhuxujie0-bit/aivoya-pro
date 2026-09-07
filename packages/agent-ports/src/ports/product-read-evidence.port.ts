import { createHash } from 'node:crypto'

import { z } from 'zod'

import { archiveEntryPathSchema } from '@aivoya/contracts'

import { PortError, definePort } from '../port-contract.js'

/**
 * Locator variants, verbatim from the knowledge store's `EvidenceLocatorType` enum.
 *
 * The store keeps every coordinate on one wide row — `page_number`, `paragraph_number`,
 * `table_number`, `slide_number`, `sheet_name`, `cell_range`, `start_offset`, `end_offset`,
 * `start_ms`, `end_ms` — with `locator_type` saying
 * which coordinates mean anything. A nullable `archive_entry_path` wraps that direct locator
 * without changing its scalar representation. This port narrows the row to a real discriminated
 * union and drops everything the declared variant does not own, so downstream cannot read a
 * millisecond offset off a page citation.
 *
 * Today the table also refuses to store such a row: `knowledge_evidence_locator_shape` requires
 * every column outside the declared variant to be NULL. That check is a property of one schema at
 * one moment, though, and this contract is meant to outlive it — a type this wide should not be
 * trusted at a boundary because a CHECK constraint elsewhere currently happens to be strict.
 */
const directLocatorSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PAGE'), pageNumber: z.number().int().min(1) }).strict(),
  z.object({ type: z.literal('PARAGRAPH'), paragraphNumber: z.number().int().min(1) }).strict(),
  z.object({ type: z.literal('TABLE'), tableNumber: z.number().int().min(1) }).strict(),
  z.object({ type: z.literal('SLIDE'), slideNumber: z.number().int().min(1) }).strict(),
  z.object({
    type: z.literal('TEXT_RANGE'),
    startOffset: z.number().int().min(0),
    endOffset: z.number().int().min(0),
  }).strict(),
  z.object({
    type: z.literal('TIME_RANGE'),
    startMs: z.number().int().min(0),
    endMs: z.number().int().min(0),
  }).strict(),
  z.object({
    type: z.literal('SHEET_CELL'),
    sheetName: z.string().min(1).max(160),
    cellRange: z.string().min(1).max(64),
  }).strict(),
  z.object({ type: z.literal('WHOLE_FILE') }).strict(),
])

const locatorSchema = z.union([
  directLocatorSchema,
  z.object({
    type: z.literal('ARCHIVE_ENTRY'),
    path: archiveEntryPathSchema,
    locator: directLocatorSchema,
  }).strict(),
])

export type ProductEvidenceLocator = z.infer<typeof locatorSchema>

const requestSchema = z.object({
  productId: z.string().min(1).max(256),
  knowledgeVersionId: z.string().min(1).max(256),
}).strict()

export type ProductReadEvidenceRequest = z.infer<typeof requestSchema>

const segmentSchema = z.object({
  segmentId: z.string().min(1),
  productFileRef: z.string().min(1),
  locator: locatorSchema,
  excerpt: z.string().min(1).max(20_000),
  excerptSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Normalised to the 0..1 ratio the rest of the agent contracts use. */
  confidence: z.number().min(0).max(1),
  capturedAt: z.string().min(1),
}).strict()

const responseSchema = z.object({
  knowledgeVersionId: z.string().min(1),
  segments: z.array(segmentSchema).max(1_000),
}).strict()

export type ProductReadEvidenceResult = z.infer<typeof responseSchema>

function fail(): never {
  throw new PortError('PORT_INVALID_RESPONSE', false, 'product.read-evidence')
}

function int(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail()
  return value
}

function str(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) fail()
  return value
}

function readDirectLocator(row: Record<string, unknown>): z.infer<typeof directLocatorSchema> {
  switch (row.locatorType) {
    case 'PAGE': return { type: 'PAGE', pageNumber: int(row.pageNumber) }
    case 'PARAGRAPH': return { type: 'PARAGRAPH', paragraphNumber: int(row.paragraphNumber) }
    case 'TABLE': return { type: 'TABLE', tableNumber: int(row.tableNumber) }
    case 'SLIDE': return { type: 'SLIDE', slideNumber: int(row.slideNumber) }
    case 'TEXT_RANGE': return { type: 'TEXT_RANGE', startOffset: int(row.startOffset), endOffset: int(row.endOffset) }
    case 'TIME_RANGE': return { type: 'TIME_RANGE', startMs: int(row.startMs), endMs: int(row.endMs) }
    case 'SHEET_CELL': return { type: 'SHEET_CELL', sheetName: str(row.sheetName), cellRange: str(row.cellRange) }
    case 'WHOLE_FILE': return { type: 'WHOLE_FILE' }
    default: return fail()
  }
}

function readLocator(row: Record<string, unknown>): ProductEvidenceLocator {
  const locator = readDirectLocator(row)
  if (row.archiveEntryPath === null || row.archiveEntryPath === undefined) return locator
  return { type: 'ARCHIVE_ENTRY', path: str(row.archiveEntryPath), locator }
}

/**
 * `KnowledgeEvidence.confidence` is an `Int` in Postgres on a 0..100 scale, while every other
 * confidence in the agent contracts is a 0..1 number. Two different units under one field name is
 * exactly the kind of thing that silently produces a 100x error, so the conversion happens here,
 * once, and a value that does not look like the store's scale is refused rather than clamped.
 */
function ratioFromStoreInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) fail()
  return value / 100
}

export const productReadEvidencePort = definePort({
  portId: 'product.read-evidence',
  requestVersion: 'product.read-evidence/request/1',
  responseVersion: 'product.read-evidence/response/2',
  requestSchema,
  responseSchema,
  parseResponse: (raw, request) => {
    const knowledgeVersionId = str(raw.knowledge_version_id)
    if (knowledgeVersionId !== request.knowledgeVersionId) fail()

    const rows = raw.segments
    if (!Array.isArray(rows)) fail()

    const seen = new Set<string>()
    const segments = rows.map((entry) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) fail()
      const row = entry as Record<string, unknown>

      const segmentId = str(row.id)
      if (seen.has(segmentId)) {
        // Deduping here would hide a store defect and quietly change the evidence count a
        // downstream fingerprint is computed over.
        fail()
      }
      seen.add(segmentId)

      const excerpt = str(row.excerpt)
      const excerptSha256 = str(row.excerptSha256)
      if (!/^[0-9a-f]{64}$/.test(excerptSha256)) fail()
      if (createHash('sha256').update(excerpt, 'utf8').digest('hex') !== excerptSha256) {
        // Evidence is immutable and content-addressed. A digest that does not describe its own
        // excerpt means the record was altered after capture, and no amount of downstream care
        // recovers from accepting it here.
        throw new PortError('PORT_EVIDENCE_TAMPERED', false, 'product.read-evidence')
      }

      return {
        segmentId,
        productFileRef: str(row.productFileId),
        locator: readLocator(row),
        excerpt,
        excerptSha256,
        confidence: ratioFromStoreInteger(row.confidence),
        capturedAt: str(row.createdAt),
      }
    })

    return { knowledgeVersionId, segments }
  },
})
