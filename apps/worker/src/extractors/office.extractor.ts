import { type ArchiveBudget, unzipPackage } from './archive.extractor.js'
import {
  appendBoundedSegment,
  cooperativeCheckpoint,
  DocumentExtractionError,
  normalizeWhitespaceBounded,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type UnnumberedSegment,
} from './extractor.types.js'
import { decodeSafeUtf8 } from './text.extractor.js'

const officeMimeTypes = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const

export async function extractOffice(
  mimeType: string,
  bytes: Uint8Array,
  limits: ExtractionLimits,
  outputBudget: ExtractionOutputBudget,
  signal: AbortSignal,
  archiveBudget?: ArchiveBudget,
): Promise<readonly UnnumberedSegment[]> {
  signal.throwIfAborted()
  const entries = await unzipPackage(bytes, limits, signal, archiveBudget)
  rejectEncryptedPackage(entries)
  const contentTypes = requiredXml(entries, '[Content_Types].xml')
  if (mimeType === officeMimeTypes.docx) {
    if (!contentTypes.includes('wordprocessingml.document.main+xml')) throw new DocumentExtractionError('MIME_MISMATCH')
    return extractDocx(entries, limits, outputBudget, signal)
  }
  if (mimeType === officeMimeTypes.pptx) {
    if (!contentTypes.includes('presentationml.presentation.main+xml')) throw new DocumentExtractionError('MIME_MISMATCH')
    return extractPptx(entries, limits, outputBudget, signal)
  }
  if (mimeType === officeMimeTypes.xlsx) {
    if (!contentTypes.includes('spreadsheetml.sheet.main+xml')) throw new DocumentExtractionError('MIME_MISMATCH')
    return extractXlsx(entries, limits, outputBudget, signal)
  }
  throw new DocumentExtractionError('UNSUPPORTED_MIME')
}

async function extractDocx(
  entries: ReadonlyMap<string, Uint8Array>,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  const xml = requiredXml(entries, 'word/document.xml')
  const output: UnnumberedSegment[] = []
  let paragraphNumber = 0
  let tableNumber = 0
  let blocks = 0
  for (const match of xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/gu)) {
    if (blocks++ > 0 && (blocks & 255) === 0) await cooperativeCheckpoint(signal)
    const maximum = Math.min(limits.maxSegmentCharacters, budget.remainingCharacters)
    const isTable = match[0].startsWith('<w:tbl')
    const text = isTable ? tableText(match[0], maximum) : textNodes(match[0], maximum)
    if (!text) continue
    appendBoundedSegment(output, isTable
      ? { text, locator: { type: 'TABLE', tableNumber: ++tableNumber } }
      : { text, locator: { type: 'PARAGRAPH', paragraphNumber: ++paragraphNumber } }, limits, budget)
    if (budget.remainingCharacters === 0) break
  }
  return output
}

async function extractPptx(
  entries: ReadonlyMap<string, Uint8Array>,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  const slides = [...entries.entries()]
    .flatMap(([name, bytes]) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/u.exec(name)
      return match ? [{ page: Number(match[1]), bytes }] : []
    })
    .sort((left, right) => left.page - right.page)
  const output: UnnumberedSegment[] = []
  for (const { page, bytes } of slides) {
    await cooperativeCheckpoint(signal)
    const text = textNodes(safeXml(bytes), Math.min(limits.maxSegmentCharacters, budget.remainingCharacters))
    if (text) appendBoundedSegment(output, { text, locator: { type: 'SLIDE', slideNumber: page } }, limits, budget)
    if (budget.remainingCharacters === 0) break
  }
  return output
}

async function extractXlsx(
  entries: ReadonlyMap<string, Uint8Array>,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  const workbook = requiredXml(entries, 'xl/workbook.xml')
  const relationships = requiredXml(entries, 'xl/_rels/workbook.xml.rels')
  const relationshipTargets = new Map(
    [...relationships.matchAll(/<Relationship\b[^>]*>/gu)].flatMap((match) => {
      const id = attribute(match[0], 'Id')
      const target = attribute(match[0], 'Target')
      return id && target ? [[id, normalizeWorkbookTarget(target)] as const] : []
    }),
  )
  const sharedStrings = entries.has('xl/sharedStrings.xml')
    ? [...safeXml(entries.get('xl/sharedStrings.xml')!).matchAll(/<si\b[\s\S]*?<\/si>/gu)]
      .map((match) => textNodes(match[0], limits.maxSegmentCharacters))
    : []
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/gu)].flatMap((match) => {
    const name = attribute(match[0], 'name')
    const relationshipId = attribute(match[0], 'r:id')
    const path = relationshipId ? relationshipTargets.get(relationshipId) : undefined
    return name && path ? [{ name: decodeXml(name), path }] : []
  }).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)

  const output: UnnumberedSegment[] = []
  for (const sheet of sheets) {
    await cooperativeCheckpoint(signal)
    const xml = requiredXml(entries, sheet.path)
    let cells = 0
    for (const match of xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gu)) {
      if (cells++ > 0 && (cells & 255) === 0) await cooperativeCheckpoint(signal)
      const cell = attribute(match[1]!, 'r')
      if (!cell) continue
      const type = attribute(match[1]!, 't')
      const valueMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/u.exec(match[2]!)
      let value = ''
      if (type === 'inlineStr') value = textNodes(match[2]!, limits.maxSegmentCharacters)
      else if (valueMatch) {
        const raw = normalizeWhitespaceBounded(decodeXml(valueMatch[1]!), limits.maxSegmentCharacters)
        value = type === 's' ? sharedStrings[Number(raw)] ?? '' : raw
      }
      value = normalizeWhitespaceBounded(value, Math.min(limits.maxSegmentCharacters, budget.remainingCharacters))
      if (value) appendBoundedSegment(output, { text: value, locator: { type: 'CELL', sheetName: sheet.name, cell } }, limits, budget)
      if (budget.remainingCharacters === 0) return output
    }
  }
  return output
}

function normalizeWorkbookTarget(target: string): string {
  const clean = target.replace(/^\//u, '')
  if (clean.startsWith('xl/')) return clean
  return `xl/${clean.replace(/^\.\//u, '')}`
}

function rejectEncryptedPackage(entries: ReadonlyMap<string, Uint8Array>): void {
  if (entries.has('EncryptionInfo') || entries.has('EncryptedPackage')) {
    throw new DocumentExtractionError('ARCHIVE_ENCRYPTED')
  }
}

function requiredXml(entries: ReadonlyMap<string, Uint8Array>, name: string): string {
  const bytes = entries.get(name)
  if (!bytes) throw new DocumentExtractionError('INVALID_DOCUMENT')
  return safeXml(bytes)
}

function safeXml(bytes: Uint8Array): string {
  const xml = decodeSafeUtf8(bytes)
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) throw new DocumentExtractionError('INVALID_DOCUMENT')
  return xml
}

function textNodes(xml: string, maximum: number): string {
  let output = ''
  for (const match of xml.matchAll(/<(?:w:t|a:t|t)\b[^>]*>([\s\S]*?)<\/(?:w:t|a:t|t)>/gu)) {
    const value = normalizeWhitespaceBounded(decodeXml(match[1]!), maximum)
    if (!value) continue
    output = `${output}${output ? ' ' : ''}${value}`.slice(0, maximum)
    if (output.length >= maximum) break
  }
  return output
}

function tableText(xml: string, maximum: number): string {
  let output = ''
  for (const row of xml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/gu)) {
    let rowText = ''
    for (const cell of row[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/gu)) {
      const value = textNodes(cell[0], maximum)
      if (value) rowText = `${rowText}${rowText ? ' | ' : ''}${value}`.slice(0, maximum)
      if (rowText.length >= maximum) break
    }
    if (rowText) output = `${output}${output ? ' ' : ''}${rowText}`.slice(0, maximum)
    if (output.length >= maximum) break
  }
  return output
}

function attribute(tag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = new RegExp(`(?:^|\\s)${escaped}=(?:"([^"]*)"|'([^']*)')`, 'u').exec(tag)
  return match?.[1] ?? match?.[2]
}

function decodeXml(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([a-f0-9]+)|amp|lt|gt|quot|apos);/giu, (entity, decimal: string | undefined, hex: string | undefined) => {
    if (decimal || hex) {
      const codePoint = decimal ? Number(decimal) : Number.parseInt(hex!, 16)
      if (!isValidXmlCodePoint(codePoint)) throw new DocumentExtractionError('INVALID_DOCUMENT')
      return String.fromCodePoint(codePoint)
    }
    return ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" } as const)[entity.toLowerCase() as '&amp;'] ?? entity
  })
}

function isValidXmlCodePoint(value: number): boolean {
  return Number.isSafeInteger(value) && (value === 0x9 || value === 0xa || value === 0xd
    || (value >= 0x20 && value <= 0xd7ff)
    || (value >= 0xe000 && value <= 0xfffd)
    || (value >= 0x10000 && value <= 0x10ffff))
}
