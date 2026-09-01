import { CompoundFile, detectOleDoc } from '@mdgate/containers'
import { toMarkdown } from '@mdgate/doc'
import { CellError, readXls } from 'xls-reader'

import {
  appendBoundedSegment,
  cooperativeCheckpoint,
  DocumentExtractionError,
  normalizeWhitespaceBounded,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type UnnumberedSegment,
} from './extractor.types.js'

const DOC = 'application/msword'
const XLS = 'application/vnd.ms-excel'

export async function extractLegacyOffice(
  mimeType: string,
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  signal.throwIfAborted()
  const kind = detectOleDoc(bytes)
  if ((mimeType === DOC && kind !== 'doc') || (mimeType === XLS && kind !== 'xls')) {
    throw new DocumentExtractionError('MIME_MISMATCH')
  }
  if (mimeType === DOC) return extractDoc(bytes, limits, budget, signal)
  if (mimeType === XLS) return extractXls(bytes, limits, budget, signal)
  throw new DocumentExtractionError('UNSUPPORTED_MIME')
}

async function extractDoc(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  let markdown: string
  try {
    markdown = await toMarkdown(bytes)
  } catch (error) {
    if (isConversionError(error, 'encrypted')) throw new DocumentExtractionError('DOCUMENT_ENCRYPTED')
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }
  signal.throwIfAborted()
  const output: UnnumberedSegment[] = []
  let paragraphNumber = 0
  let tableNumber = 0
  for (const block of markdown.split(/\n\s*\n/gu)) {
    await cooperativeCheckpoint(signal)
    const lines = block.split(/\r?\n/gu).map((line) => line.trim()).filter(Boolean)
    if (lines.length === 0) continue
    const tableLines = lines.filter((line) => /^\|.*\|$/u.test(line) && !/^\|(?:\s*:?-+:?\s*\|)+$/u.test(line))
    const raw = tableLines.length > 0
      ? tableLines.map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim()).filter(Boolean).join(' | ')).filter(Boolean).join(' ')
      : lines.map(stripMarkdownSyntax).join(' ')
    const text = normalizeWhitespaceBounded(raw, Math.min(limits.maxSegmentCharacters, budget.remainingCharacters))
    if (!text) continue
    appendBoundedSegment(output, tableLines.length > 0
      ? { text, locator: { type: 'TABLE', tableNumber: ++tableNumber } }
      : { text, locator: { type: 'PARAGRAPH', paragraphNumber: ++paragraphNumber } }, limits, budget)
    if (budget.remainingCharacters === 0) break
  }
  if (output.length === 0) throw new DocumentExtractionError('INVALID_DOCUMENT')
  return output
}

async function extractXls(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  try {
    const ole = CompoundFile.open(bytes)
    const workbookStream = ole.exists('Workbook') ? ole.readStream('Workbook') : ole.readStream('Book')
    await validateBiffWorkbook(workbookStream, limits, signal)
  } catch (error) {
    if (error instanceof DocumentExtractionError) throw error
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }

  let workbook: ReturnType<typeof readXls>
  try {
    workbook = readXls(bytes)
  } catch {
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }
  const output: UnnumberedSegment[] = []
  for (const sheet of workbook.sheets) {
    for (let rowIndex = 0; rowIndex < sheet.rows.length; rowIndex += 1) {
      if ((rowIndex & 255) === 0) await cooperativeCheckpoint(signal)
      const row = sheet.rows[rowIndex]!
      for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
        const text = normalizeWhitespaceBounded(cellText(row[columnIndex]), Math.min(limits.maxSegmentCharacters, budget.remainingCharacters))
        if (!text) continue
        appendBoundedSegment(output, {
          text,
          locator: { type: 'CELL', sheetName: sheet.name, cell: `${columnName(columnIndex)}${rowIndex + 1}` },
        }, limits, budget)
        if (budget.remainingCharacters === 0) return output
      }
    }
  }
  if (output.length === 0) throw new DocumentExtractionError('INVALID_DOCUMENT')
  return output
}

function stripMarkdownSyntax(value: string): string {
  return value
    .replace(/^#{1,6}\s+/u, '')
    .replace(/^[-+*]\s+/u, '')
    .replace(/^\d+[.)]\s+/u, '')
    .replace(/^>\s?/u, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/[*_~`]/gu, '')
}

async function validateBiffWorkbook(
  stream: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
): Promise<void> {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
  let offset = 0
  let records = 0
  let sheets = 0
  let cells = 0
  let parsedSheets = 0
  let totalDenseArea = 0
  let currentSheet: { maxRow: number; maxColumn: number } | undefined
  const recordCoordinate = (row: number, column: number) => {
    validateCellCoordinate(row, column, limits)
    if (currentSheet) {
      currentSheet.maxRow = Math.max(currentSheet.maxRow, row + 1)
      currentSheet.maxColumn = Math.max(currentSheet.maxColumn, column + 1)
    }
  }
  const finishSheet = () => {
    if (!currentSheet) return
    const denseArea = currentSheet.maxRow * currentSheet.maxColumn
    if (denseArea > limits.maxSpreadsheetDenseCellsPerSheet) limitExceeded()
    totalDenseArea += denseArea
    if (totalDenseArea > limits.maxSpreadsheetDenseCellsTotal) limitExceeded()
    parsedSheets += 1
    currentSheet = undefined
  }
  while (offset + 4 <= stream.byteLength) {
    if (records > 0 && (records & 4_095) === 0) await cooperativeCheckpoint(signal)
    const type = view.getUint16(offset, true)
    const length = view.getUint16(offset + 2, true)
    if (offset + 4 + length > stream.byteLength) throw new DocumentExtractionError('INVALID_DOCUMENT')
    if (offset === 0 && type !== 0x0809) throw new DocumentExtractionError('INVALID_DOCUMENT')
    const dataOffset = offset + 4
    if (type === 0x002f) throw new DocumentExtractionError('DOCUMENT_ENCRYPTED')
    if (type === 0x0809) {
      if (length < 4) throw new DocumentExtractionError('INVALID_DOCUMENT')
      const substreamType = view.getUint16(dataOffset + 2, true)
      if (substreamType === 0x0010) {
        finishSheet()
        currentSheet = { maxRow: 0, maxColumn: 0 }
      }
    } else if (type === 0x000a) {
      finishSheet()
    } else if (type === 0x0085) {
      if (length < 6) throw new DocumentExtractionError('INVALID_DOCUMENT')
      if (stream[dataOffset + 5] === 0) {
        sheets += 1
        if (sheets > limits.maxSpreadsheetSheets) limitExceeded()
      }
    } else if (SINGLE_CELL_RECORDS.has(type)) {
      if (length < 4) throw new DocumentExtractionError('INVALID_DOCUMENT')
      recordCoordinate(view.getUint16(dataOffset, true), view.getUint16(dataOffset + 2, true))
      cells += 1
    } else if (type === 0x00bd || type === 0x00be) {
      if (length < 6) throw new DocumentExtractionError('INVALID_DOCUMENT')
      const row = view.getUint16(dataOffset, true)
      const firstColumn = view.getUint16(dataOffset + 2, true)
      const lastColumn = view.getUint16(dataOffset + length - 2, true)
      if (lastColumn < firstColumn) throw new DocumentExtractionError('INVALID_DOCUMENT')
      recordCoordinate(row, lastColumn)
      cells += lastColumn - firstColumn + 1
    }
    if (cells > limits.maxSpreadsheetCells) limitExceeded()
    offset += 4 + length
    records += 1
  }
  const trailing = stream.subarray(offset)
  if (trailing.byteLength > 512 || trailing.some((byte) => byte !== 0)
    || sheets === 0 || parsedSheets === 0 || currentSheet !== undefined) {
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }
}

const SINGLE_CELL_RECORDS = new Set([
  0x00fd, 0x0204, 0x00d6, 0x0203, 0x027e, 0x0201, 0x0205, 0x0006,
])

function validateCellCoordinate(row: number, column: number, limits: ExtractionLimits): void {
  if (row + 1 > limits.maxSpreadsheetRows || column >= 256) limitExceeded()
}

function limitExceeded(): never {
  throw new DocumentExtractionError('DOCUMENT_LIMIT_EXCEEDED')
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (value instanceof CellError) return value.code
  return String(value)
}

function columnName(index: number): string {
  let value = index + 1
  let output = ''
  while (value > 0) {
    value -= 1
    output = String.fromCharCode(65 + (value % 26)) + output
    value = Math.floor(value / 26)
  }
  return output
}

function isConversionError(value: unknown, code: string): boolean {
  return typeof value === 'object' && value !== null && 'code' in value && value.code === code
}
