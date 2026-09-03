import { Unzip, UnzipInflate } from 'fflate'
import { detectOleDoc } from '@mdgate/containers'

import {
  cooperativeCheckpoint,
  DocumentExtractionError,
  type DirectSourceLocator,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type UnnumberedSegment,
  type UnnumberedVisual,
} from './extractor.types.js'
import { decodeSafeUtf8, looksLikeForbiddenMarkup } from './text.extractor.js'

interface ZipEntryMetadata {
  readonly name: string
  readonly flags: number
  readonly compressionMethod: number
  readonly compressedSize: number
  readonly uncompressedSize: number
  readonly externalAttributes: number
  readonly crc32: number
  readonly localHeaderOffset: number
}

export interface ArchiveBudget {
  entries: number
  uncompressedBytes: number
  actualUncompressedBytes: number
}

type EntryExtractor = (
  mimeType: string,
  bytes: Uint8Array,
  signal: AbortSignal,
  archiveBudget: ArchiveBudget,
  outputBudget: ExtractionOutputBudget,
) => Promise<Readonly<{
  segments: readonly UnnumberedSegment[]
  visuals?: readonly UnnumberedVisual[]
}>>

export interface ArchiveExtraction {
  readonly segments: readonly UnnumberedSegment[]
  readonly visuals?: readonly UnnumberedVisual[]
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const DOC = 'application/msword'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const XLS = 'application/vnd.ms-excel'

const supportedArchiveMemberMimeTypes = new Set([
  'application/pdf',
  DOC,
  DOCX,
  XLS,
  XLSX,
  'image/png',
  'image/jpeg',
  'image/webp',
])

export function isZipSignature(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
}

export function detectContentMime(bytes: Uint8Array): string | undefined {
  if (startsWithAscii(bytes, '%PDF-')) return 'application/pdf'
  if (hasPrefix(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png'
  if (hasPrefix(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (bytes.byteLength >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp'
  if (bytes.byteLength >= 12 && ascii(bytes, 4, 4) === 'ftyp') {
    const brands = ascii(bytes, 8, Math.min(bytes.byteLength - 8, 32))
    return brands.includes('qt  ') ? 'video/quicktime' : 'video/mp4'
  }
  if (hasPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    try {
      const kind = detectOleDoc(bytes)
      if (kind === 'doc') return DOC
      if (kind === 'xls') return XLS
    } catch {
      return undefined
    }
  }
  if (isZipSignature(bytes)) {
    const names = listCentralDirectory(bytes).map((entry) => entry.name)
    if (names.includes('word/document.xml')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if (names.includes('ppt/presentation.xml')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    if (names.includes('xl/workbook.xml')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    return 'application/zip'
  }
  try {
    const text = decodeSafeUtf8(bytes)
    return looksLikeForbiddenMarkup(text) ? undefined : 'text/plain'
  } catch {
    return undefined
  }
}

export async function unzipPackage(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
  budget: ArchiveBudget = { entries: 0, uncompressedBytes: 0, actualUncompressedBytes: 0 },
): Promise<ReadonlyMap<string, Uint8Array>> {
  return validatedUnzip(bytes, limits, budget, signal)
}

export async function extractArchive(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
  extractEntry: EntryExtractor,
  outputBudget: ExtractionOutputBudget,
): Promise<ArchiveExtraction> {
  const budget: ArchiveBudget = { entries: 0, uncompressedBytes: 0, actualUncompressedBytes: 0 }
  signal.throwIfAborted()
  const entries = await validatedUnzip(bytes, limits, budget, signal)
  const segments: UnnumberedSegment[] = []
  const visuals: UnnumberedVisual[] = []
  let processableEntries = 0
  for (const [name, body] of [...entries.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
    signal.throwIfAborted()
    if (name.endsWith('/')) continue
    const mimeType = detectContentMime(body)
    if (!mimeType) continue
    if (mimeType === 'application/zip') throw new DocumentExtractionError('ARCHIVE_NESTING_LIMIT')
    if (!supportedArchiveMemberMimeTypes.has(mimeType)) continue
    processableEntries += 1
    const raster = mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp'
    if (outputBudget.remainingCharacters === 0 && !raster) continue
    const extracted = await extractEntry(mimeType, body, signal, budget, outputBudget)
    for (const segment of extracted.segments) {
      if (segment.locator.type === 'ARCHIVE_ENTRY') throw new DocumentExtractionError('ARCHIVE_INVALID')
      segments.push({
        text: segment.text,
        locator: { type: 'ARCHIVE_ENTRY', path: name, locator: segment.locator as DirectSourceLocator },
      })
    }
    for (const visual of extracted.visuals ?? []) {
      if (visual.locator.type === 'ARCHIVE_ENTRY') throw new DocumentExtractionError('ARCHIVE_INVALID')
      visuals.push({
        mimeType: visual.mimeType,
        bytes: visual.bytes,
        locator: { type: 'ARCHIVE_ENTRY', path: name, locator: visual.locator as DirectSourceLocator },
      })
    }
  }
  if (processableEntries === 0) throw new DocumentExtractionError('ARCHIVE_NO_PROCESSABLE_ENTRIES')
  return { segments, ...(visuals.length === 0 ? {} : { visuals }) }
}

async function validatedUnzip(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ArchiveBudget,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, Uint8Array>> {
  const metadata = listCentralDirectory(bytes)
  budget.entries += metadata.length
  if (budget.entries > limits.maxArchiveEntries) throw new DocumentExtractionError('ARCHIVE_ENTRY_LIMIT')

  for (const entry of metadata) {
    validateEntryPath(entry.name)
    validateLocalHeader(bytes, entry)
    if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) throw new DocumentExtractionError('ARCHIVE_INVALID')
    const unixMode = entry.externalAttributes >>> 16
    if ((unixMode & 0xf000) === 0xa000) throw new DocumentExtractionError('ARCHIVE_SYMLINK')
    budget.uncompressedBytes += entry.uncompressedSize
    if (budget.uncompressedBytes > limits.maxArchiveUncompressedBytes) {
      throw new DocumentExtractionError('ARCHIVE_SIZE_LIMIT')
    }
    const ratio = entry.uncompressedSize / Math.max(1, entry.compressedSize)
    if (ratio > limits.maxCompressionRatio) throw new DocumentExtractionError('ARCHIVE_COMPRESSION_RATIO')
  }

  validateLocalEntryLayout(bytes, metadata)
  const output = await inflateEntries(bytes, limits, budget, signal)
  if (output.size !== metadata.length) throw new DocumentExtractionError('ARCHIVE_INVALID')
  for (const entry of metadata) {
    const body = output.get(entry.name)
    if (!body) {
      if (entry.name.endsWith('/')) continue
      throw new DocumentExtractionError('ARCHIVE_INVALID')
    }
    if (body.byteLength !== entry.uncompressedSize) throw new DocumentExtractionError('ARCHIVE_INVALID')
    if (await crc32(body, signal) !== entry.crc32) throw new DocumentExtractionError('ARCHIVE_INVALID')
  }
  return output
}

async function inflateEntries(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ArchiveBudget,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, Uint8Array>> {
  const output = new Map<string, Uint8Array>()
  let failure: DocumentExtractionError | undefined
  const unzipper = new Unzip((file) => {
    if (failure) return
    const chunks: Uint8Array[] = []
    let length = 0
    file.ondata = (error, data, final) => {
      if (failure) return
      if (error) {
        failure = new DocumentExtractionError('ARCHIVE_INVALID')
        return
      }
      if (data) {
        length += data.byteLength
        budget.actualUncompressedBytes += data.byteLength
        if (budget.actualUncompressedBytes > limits.maxArchiveUncompressedBytes) {
          failure = new DocumentExtractionError('ARCHIVE_SIZE_LIMIT')
          file.terminate()
          return
        }
        chunks.push(data)
      }
      if (final) output.set(file.name, concatenate(chunks, length))
    }
    try {
      file.start()
    } catch {
      failure = new DocumentExtractionError('ARCHIVE_INVALID')
    }
  })
  unzipper.register(UnzipInflate)
  try {
    for (let offset = 0; offset < bytes.byteLength && !failure; offset += 1_024) {
      if (offset > 0 && (offset & 65_535) === 0) await cooperativeCheckpoint(signal)
      const end = Math.min(offset + 1_024, bytes.byteLength)
      unzipper.push(bytes.subarray(offset, end), end === bytes.byteLength)
    }
  } catch {
    signal.throwIfAborted()
    failure ??= new DocumentExtractionError('ARCHIVE_INVALID')
  }
  if (failure) throw failure
  return output
}

function listCentralDirectory(bytes: Uint8Array): readonly ZipEntryMetadata[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocdOffset = findEndOfCentralDirectory(view)
  const disk = view.getUint16(eocdOffset + 4, true)
  const centralDisk = view.getUint16(eocdOffset + 6, true)
  const diskEntries = view.getUint16(eocdOffset + 8, true)
  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const centralSize = view.getUint32(eocdOffset + 12, true)
  const centralOffset = view.getUint32(eocdOffset + 16, true)
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries || totalEntries === 0xffff) {
    throw new DocumentExtractionError('ARCHIVE_INVALID')
  }
  if (centralOffset + centralSize > eocdOffset) throw new DocumentExtractionError('ARCHIVE_INVALID')

  const entries: ZipEntryMetadata[] = []
  const names = new Set<string>()
  let offset = centralOffset
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw new DocumentExtractionError('ARCHIVE_INVALID')
    }
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const end = offset + 46 + nameLength + extraLength + commentLength
    if (end > bytes.byteLength) throw new DocumentExtractionError('ARCHIVE_INVALID')
    let name: string
    try {
      name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
    } catch {
      throw new DocumentExtractionError('ARCHIVE_INVALID')
    }
    if (names.has(name)) throw new DocumentExtractionError('ARCHIVE_INVALID')
    names.add(name)
    entries.push({
      name,
      flags: view.getUint16(offset + 8, true),
      compressionMethod: view.getUint16(offset + 10, true),
      crc32: view.getUint32(offset + 16, true),
      compressedSize: view.getUint32(offset + 20, true),
      uncompressedSize: view.getUint32(offset + 24, true),
      externalAttributes: view.getUint32(offset + 38, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
    })
    offset = end
  }
  if (offset !== centralOffset + centralSize) throw new DocumentExtractionError('ARCHIVE_INVALID')
  return entries
}

function validateLocalHeader(bytes: Uint8Array, entry: ZipEntryMetadata): { dataEnd: number; flags: number } {
  const offset = entry.localHeaderOffset
  if (offset + 30 > bytes.byteLength) throw new DocumentExtractionError('ARCHIVE_INVALID')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(offset, true) !== 0x04034b50) throw new DocumentExtractionError('ARCHIVE_INVALID')
  const flags = view.getUint16(offset + 6, true)
  if (((flags | entry.flags) & 1) !== 0) throw new DocumentExtractionError('ARCHIVE_ENCRYPTED')
  if (flags !== entry.flags || view.getUint16(offset + 8, true) !== entry.compressionMethod) {
    throw new DocumentExtractionError('ARCHIVE_INVALID')
  }
  const nameLength = view.getUint16(offset + 26, true)
  const extraLength = view.getUint16(offset + 28, true)
  const dataOffset = offset + 30 + nameLength + extraLength
  if (dataOffset + entry.compressedSize > bytes.byteLength) throw new DocumentExtractionError('ARCHIVE_INVALID')
  let localName: string
  try {
    localName = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 30, offset + 30 + nameLength))
  } catch {
    throw new DocumentExtractionError('ARCHIVE_INVALID')
  }
  if (localName !== entry.name) throw new DocumentExtractionError('ARCHIVE_INVALID')
  if ((flags & 8) === 0 && (
    view.getUint32(offset + 14, true) !== entry.crc32
    || view.getUint32(offset + 18, true) !== entry.compressedSize
    || view.getUint32(offset + 22, true) !== entry.uncompressedSize
  )) throw new DocumentExtractionError('ARCHIVE_INVALID')
  return { dataEnd: dataOffset + entry.compressedSize, flags }
}

function validateLocalEntryLayout(bytes: Uint8Array, metadata: readonly ZipEntryMetadata[]): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const centralOffset = view.getUint32(findEndOfCentralDirectory(view) + 16, true)
  const sorted = [...metadata].sort((left, right) => left.localHeaderOffset - right.localHeaderOffset)
  let expectedOffset = 0
  for (const entry of sorted) {
    if (entry.localHeaderOffset !== expectedOffset) throw new DocumentExtractionError('ARCHIVE_INVALID')
    const local = validateLocalHeader(bytes, entry)
    expectedOffset = local.dataEnd
    if ((local.flags & 8) !== 0) expectedOffset = validateDataDescriptor(view, expectedOffset, entry)
  }
  if (expectedOffset !== centralOffset) throw new DocumentExtractionError('ARCHIVE_INVALID')
}

function validateDataDescriptor(view: DataView, offset: number, entry: ZipEntryMetadata): number {
  if (offset + 12 > view.byteLength) throw new DocumentExtractionError('ARCHIVE_INVALID')
  if (view.getUint32(offset, true) === 0x08074b50) offset += 4
  if (offset + 12 > view.byteLength
    || view.getUint32(offset, true) !== entry.crc32
    || view.getUint32(offset + 4, true) !== entry.compressedSize
    || view.getUint32(offset + 8, true) !== entry.uncompressedSize) {
    throw new DocumentExtractionError('ARCHIVE_INVALID')
  }
  return offset + 12
}

function findEndOfCentralDirectory(view: DataView): number {
  const minimum = Math.max(0, view.byteLength - 65_557)
  for (let offset = view.byteLength - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      const commentLength = view.getUint16(offset + 20, true)
      if (offset + 22 + commentLength === view.byteLength) return offset
    }
  }
  throw new DocumentExtractionError('ARCHIVE_INVALID')
}

function validateEntryPath(name: string): void {
  const path = name.endsWith('/') ? name.slice(0, -1) : name
  if (!path || containsControlCharacter(name)
    || name.includes('\\') || name.startsWith('/') || /^[a-z]:/iu.test(name)) {
    throw new DocumentExtractionError('ARCHIVE_PATH_TRAVERSAL')
  }
  const parts = path.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new DocumentExtractionError('ARCHIVE_PATH_TRAVERSAL')
  }
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint < 32 || (codePoint >= 127 && codePoint <= 159)
  })
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte)
}

function startsWithAscii(bytes: Uint8Array, prefix: string): boolean {
  return ascii(bytes, 0, prefix.length) === prefix
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function concatenate(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

async function crc32(bytes: Uint8Array, signal: AbortSignal): Promise<number> {
  let crc = 0xffffffff
  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (index > 0 && (index & 65_535) === 0) await cooperativeCheckpoint(signal)
    const byte = bytes[index]!
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}
