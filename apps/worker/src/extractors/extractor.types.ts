import { PRODUCT_MATERIAL_MAX_INPUT_BYTES } from '@aivoya/contracts/products'

export type TextLocator = Readonly<{ type: 'TEXT'; lineStart: number; lineEnd: number }>
export type PageLocator = Readonly<{ type: 'PAGE'; pageNumber: number }>
export type ParagraphLocator = Readonly<{ type: 'PARAGRAPH'; paragraphNumber: number }>
export type TableLocator = Readonly<{ type: 'TABLE'; tableNumber: number }>
export type SlideLocator = Readonly<{ type: 'SLIDE'; slideNumber: number }>
export type CellLocator = Readonly<{ type: 'CELL'; sheetName: string; cell: string }>
export type RowLocator = Readonly<{ type: 'ROW'; rowNumber: number }>
export type MetadataLocator = Readonly<{ type: 'METADATA'; mediaType: 'IMAGE' | 'VIDEO' }>
export type VisualLocator = Readonly<{ type: 'VISUAL'; visualNumber: number }>

export type DirectSourceLocator =
  | TextLocator
  | PageLocator
  | ParagraphLocator
  | TableLocator
  | SlideLocator
  | CellLocator
  | RowLocator
  | MetadataLocator
  | VisualLocator

export type ArchiveEntryLocator = Readonly<{
  type: 'ARCHIVE_ENTRY'
  path: string
  locator: DirectSourceLocator
}>

export type SourceLocator = DirectSourceLocator | ArchiveEntryLocator

export interface ExtractedSegment {
  readonly id: string
  readonly text: string
  readonly locator: SourceLocator
}

export interface ExtractedVisual {
  readonly id: string
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly bytes: Uint8Array
  readonly locator: SourceLocator
}

export interface UnnumberedVisual {
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly bytes: Uint8Array
  readonly locator: SourceLocator
}

export interface ExtractedDocument {
  readonly mimeType: string
  readonly segments: readonly ExtractedSegment[]
  readonly visuals?: readonly ExtractedVisual[]
}

export interface ExtractorInput {
  /** MIME established by the upload inspection boundary; filenames are intentionally absent. */
  readonly verifiedMimeType: string
  readonly stream: ReadableStream<Uint8Array>
}

export interface ExtractionLimits {
  readonly maxInputBytes: number
  readonly maxSegmentCharacters: number
  readonly maxTotalCharacters: number
  readonly maxPdfPages: number
  readonly maxSpreadsheetSheets: number
  readonly maxSpreadsheetRows: number
  readonly maxSpreadsheetCells: number
  readonly maxSpreadsheetDenseCellsPerSheet: number
  readonly maxSpreadsheetDenseCellsTotal: number
  readonly maxArchiveEntries: number
  readonly maxArchiveUncompressedBytes: number
  readonly maxCompressionRatio: number
  readonly maxArchiveDepth: number
}

export type ExtractionLimitOverrides = Partial<ExtractionLimits>

export type DocumentExtractionErrorCode =
  | 'UNSUPPORTED_MIME'
  | 'MIME_MISMATCH'
  | 'INPUT_TOO_LARGE'
  | 'INVALID_DOCUMENT'
  | 'DOCUMENT_LIMIT_EXCEEDED'
  | 'DOCUMENT_ENCRYPTED'
  | 'ARCHIVE_INVALID'
  | 'ARCHIVE_ENCRYPTED'
  | 'ARCHIVE_ENTRY_LIMIT'
  | 'ARCHIVE_SIZE_LIMIT'
  | 'ARCHIVE_COMPRESSION_RATIO'
  | 'ARCHIVE_PATH_TRAVERSAL'
  | 'ARCHIVE_NESTING_LIMIT'
  | 'ARCHIVE_SYMLINK'
  | 'ARCHIVE_NO_PROCESSABLE_ENTRIES'

export class DocumentExtractionError extends Error {
  constructor(readonly code: DocumentExtractionErrorCode) {
    super(code)
    this.name = 'DocumentExtractionError'
  }
}

export interface UnnumberedSegment {
  readonly text: string
  readonly locator: SourceLocator
}

export interface ExtractionOutputBudget {
  remainingCharacters: number
}

export const DEFAULT_EXTRACTION_LIMITS: ExtractionLimits = Object.freeze({
  maxInputBytes: PRODUCT_MATERIAL_MAX_INPUT_BYTES,
  maxSegmentCharacters: 10_000,
  maxTotalCharacters: 100_000,
  maxPdfPages: 500,
  maxSpreadsheetSheets: 256,
  maxSpreadsheetRows: 50_000,
  maxSpreadsheetCells: 100_000,
  maxSpreadsheetDenseCellsPerSheet: 1_000_000,
  maxSpreadsheetDenseCellsTotal: 2_000_000,
  maxArchiveEntries: 100,
  maxArchiveUncompressedBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 100,
  maxArchiveDepth: 1,
})

export function resolvedExtractionLimits(overrides: ExtractionLimitOverrides = {}): ExtractionLimits {
  const limits = { ...DEFAULT_EXTRACTION_LIMITS, ...overrides }
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${name} must be a positive safe integer`)
  }
  return Object.freeze(limits)
}

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}

export function appendBoundedSegment(
  output: UnnumberedSegment[],
  segment: UnnumberedSegment,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
): boolean {
  const maximum = Math.min(limits.maxSegmentCharacters, budget.remainingCharacters)
  if (maximum <= 0) return false
  let text = ''
  let length = 0
  for (const character of segment.text) {
    if (length >= maximum) break
    text += character
    length += 1
  }
  text = text.trim()
  if (text) {
    output.push({ text, locator: segment.locator })
    budget.remainingCharacters -= [...text].length
  }
  return budget.remainingCharacters > 0
}

export function normalizeWhitespaceBounded(value: string, maximum: number): string {
  if (maximum <= 0) return ''
  let output = ''
  let whitespace = false
  let length = 0
  for (const character of value) {
    if (/\s/u.test(character)) {
      whitespace = output.length > 0
      continue
    }
    if (whitespace) {
      if (length >= maximum) break
      output += ' '
      length += 1
      whitespace = false
    }
    if (length >= maximum) break
    output += character
    length += 1
  }
  return output
}

export async function cooperativeCheckpoint(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  await new Promise<void>((resolve) => setImmediate(resolve))
  signal.throwIfAborted()
}

export function invalidDocument(): never {
  throw new DocumentExtractionError('INVALID_DOCUMENT')
}
