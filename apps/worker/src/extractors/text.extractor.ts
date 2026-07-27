import {
  appendBoundedSegment,
  cooperativeCheckpoint,
  DocumentExtractionError,
  normalizeWhitespaceBounded,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type UnnumberedSegment,
} from './extractor.types.js'

const decoder = new TextDecoder('utf-8', { fatal: true })

export function decodeSafeUtf8(bytes: Uint8Array): string {
  let value: string
  try {
    value = decoder.decode(bytes)
  } catch {
    throw new DocumentExtractionError('MIME_MISMATCH')
  }
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if ((codePoint < 32 && codePoint !== 9 && codePoint !== 10 && codePoint !== 13) || codePoint === 127) {
      throw new DocumentExtractionError('MIME_MISMATCH')
    }
  }
  return value.replace(/^\uFEFF/u, '')
}

export function looksLikeForbiddenMarkup(value: string): boolean {
  const start = value.trimStart().slice(0, 256).toLowerCase()
  return start.startsWith('<!doctype html') || start.startsWith('<html') || start.startsWith('<svg')
}

export async function extractText(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  const value = decodeSafeUtf8(bytes)
  if (looksLikeForbiddenMarkup(value)) throw new DocumentExtractionError('MIME_MISMATCH')
  const output: UnnumberedSegment[] = []
  let start = 0
  let lineNumber = 1
  while (start <= value.length && budget.remainingCharacters > 0) {
    signal.throwIfAborted()
    let end = start
    while (end < value.length && value[end] !== '\n' && value[end] !== '\r') {
      end += 1
      if (end > start && ((end - start) & 16_383) === 0) await cooperativeCheckpoint(signal)
    }
    const text = normalizeWhitespaceBounded(value.slice(start, end), Math.min(limits.maxSegmentCharacters, budget.remainingCharacters))
    if (text) appendBoundedSegment(output, { text, locator: { type: 'TEXT', lineStart: lineNumber, lineEnd: lineNumber } }, limits, budget)
    if (end >= value.length) break
    if (value[end] === '\r' && value[end + 1] === '\n') end += 1
    start = end + 1
    lineNumber += 1
    if ((lineNumber & 255) === 0) await cooperativeCheckpoint(signal)
  }
  return output
}

export async function extractCsv(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  const value = decodeSafeUtf8(bytes)
  if (looksLikeForbiddenMarkup(value)) throw new DocumentExtractionError('MIME_MISMATCH')
  const output: UnnumberedSegment[] = []
  let rowText = ''
  let fieldText = ''
  let rowNumber = 1
  let quoted = false
  for (let index = 0; index < value.length; index += 1) {
    if (index > 0 && (index & 16_383) === 0) await cooperativeCheckpoint(signal)
    const character = value[index]!
    if (character === '"') {
      if (quoted && value[index + 1] === '"') {
        if (fieldText.length < limits.maxSegmentCharacters) fieldText += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (character === ',' && !quoted) {
      rowText = appendCsvField(rowText, fieldText, limits.maxSegmentCharacters)
      fieldText = ''
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && value[index + 1] === '\n') index += 1
      rowText = appendCsvField(rowText, fieldText, limits.maxSegmentCharacters)
      if (rowText) appendBoundedSegment(output, { text: rowText, locator: { type: 'ROW', rowNumber } }, limits, budget)
      if (budget.remainingCharacters === 0) return output
      rowText = ''
      fieldText = ''
      rowNumber += 1
    } else {
      if (fieldText.length < limits.maxSegmentCharacters) fieldText += character
    }
  }
  if (quoted) throw new DocumentExtractionError('INVALID_DOCUMENT')
  rowText = appendCsvField(rowText, fieldText, limits.maxSegmentCharacters)
  if (rowText && budget.remainingCharacters > 0) {
    appendBoundedSegment(output, { text: rowText, locator: { type: 'ROW', rowNumber } }, limits, budget)
  }
  return output
}

function appendCsvField(row: string, field: string, maximum: number): string {
  const normalized = normalizeWhitespaceBounded(field, maximum)
  if (!normalized || row.length >= maximum) return row
  const separator = row ? ' | ' : ''
  return `${row}${separator}${normalized}`.slice(0, maximum)
}
