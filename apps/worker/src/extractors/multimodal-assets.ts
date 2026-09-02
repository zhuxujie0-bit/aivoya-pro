import { createHash } from 'node:crypto'

import { createCanvas } from '@napi-rs/canvas'
import type {
  PDFPageProxy,
  RenderParameters,
} from 'pdfjs-dist/types/src/display/api.js'

import { detectContentMime, unzipPackage } from './archive.extractor.js'
import {
  cooperativeCheckpoint,
  DocumentExtractionError,
  type DirectSourceLocator,
  type ExtractionLimits,
} from './extractor.types.js'
import { decodeSafeUtf8 } from './text.extractor.js'

const DOCX =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX =
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

/** Maximum native canvas allocation used for one rendered PDF page. */
export const MAX_RENDER_PIXELS = 16_000_000
export const MAX_RENDER_DIMENSION = 4_096
/** Rendered pages are JPEGs so a complex page cannot create an unbounded output blob. */
export const MAX_RENDERED_BYTES = 8 * 1024 * 1024

export type MultimodalAssetMimeType = 'image/png' | 'image/jpeg' | 'image/webp'

export interface MultimodalAssetCandidate {
  readonly bytes: Uint8Array
  readonly mimeType: MultimodalAssetMimeType
  readonly sha256: string
  readonly locator: MultimodalAssetLocator
  readonly width: number
  readonly height: number
}

export type MultimodalAssetLocator =
  | DirectSourceLocator
  | Readonly<{
      type: 'WHOLE_FILE'
    }>
  | Readonly<{
      type: 'ARCHIVE_ENTRY'
      path: string
      locator: MultimodalAssetArchiveInnerLocator
    }>

type MultimodalAssetArchiveInnerLocator =
  DirectSourceLocator | Readonly<{ type: 'WHOLE_FILE' }>

/**
 * Extracts image bytes for a later vision/OCR stage. It deliberately does not persist a data URL
 * or base64 representation: callers receive bounded binary bytes plus deterministic provenance.
 * XLSX embedded images are enumerated through the shared OOXML media operator.
 * PPTX remains reserved for a later phase and returns no candidates in this slice.
 */
export async function extractMultimodalAssets(
  mimeType: string,
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
): Promise<readonly MultimodalAssetCandidate[]> {
  signal.throwIfAborted()
  const normalizedMimeType = normalizeMimeType(mimeType)
  if (
    ![DOCX, PPTX, XLSX, 'application/pdf', ...IMAGE_MIME_TYPES].includes(
      normalizedMimeType,
    )
  ) {
    throw new DocumentExtractionError('UNSUPPORTED_MIME')
  }
  if (bytes.byteLength > limits.maxInputBytes)
    throw new DocumentExtractionError('INPUT_TOO_LARGE')
  if (bytes.byteLength === 0)
    throw new DocumentExtractionError('INVALID_DOCUMENT')

  if (normalizedMimeType === PPTX) return []
  if (normalizedMimeType === XLSX)
    return extractXlsxAssets(bytes, limits, signal)
  if (normalizedMimeType === 'application/pdf')
    return extractPdfAssets(bytes, limits, signal)
  if (normalizedMimeType === DOCX)
    return extractDocxAssets(bytes, limits, signal)
  return [
    await imageAsset(normalizedMimeType, bytes, { type: 'WHOLE_FILE' }, signal),
  ]
}

async function imageAsset(
  expectedMimeType: string,
  bytes: Uint8Array,
  locator: MultimodalAssetLocator,
  signal: AbortSignal,
): Promise<MultimodalAssetCandidate> {
  signal.throwIfAborted()
  const detectedMimeType = detectContentMime(bytes)
  if (detectedMimeType === 'text/plain' || detectedMimeType === undefined) {
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }
  if (
    detectedMimeType !== expectedMimeType ||
    !IMAGE_MIME_TYPES.has(detectedMimeType)
  ) {
    throw new DocumentExtractionError('MIME_MISMATCH')
  }
  const dimensions = await imageDimensions(detectedMimeType, bytes, signal)
  if (!dimensions) throw new DocumentExtractionError('INVALID_DOCUMENT')
  const output = Uint8Array.from(bytes)
  const outputMimeType = detectedMimeType as MultimodalAssetMimeType
  return {
    bytes: output,
    mimeType: outputMimeType,
    sha256: digest(output),
    locator,
    width: dimensions.width,
    height: dimensions.height,
  }
}

async function extractPdfAssets(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
): Promise<readonly MultimodalAssetCandidate[]> {
  signal.throwIfAborted()
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const loadingTask = getDocument({
      data: bytes.slice(),
      useWorkerFetch: false,
      useWasm: false,
      stopAtErrors: true,
      maxImageSize: MAX_RENDER_PIXELS,
      disableFontFace: true,
      useSystemFonts: true,
      verbosity: 0,
    })
    const abort = () => {
      void loadingTask.destroy()
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const document = await loadingTask.promise
      if (document.numPages > limits.maxPdfPages)
        throw new DocumentExtractionError('DOCUMENT_LIMIT_EXCEEDED')
      const assets: MultimodalAssetCandidate[] = []
      for (
        let pageNumber = 1;
        pageNumber <= document.numPages;
        pageNumber += 1
      ) {
        signal.throwIfAborted()
        const page = await document.getPage(pageNumber)
        try {
          const rendered = await renderPdfPage(page, signal)
          if (rendered.bytes.byteLength > MAX_RENDERED_BYTES) {
            throw new DocumentExtractionError('DOCUMENT_LIMIT_EXCEEDED')
          }
          const output = Uint8Array.from(rendered.bytes)
          assets.push({
            bytes: output,
            mimeType: 'image/jpeg',
            sha256: digest(output),
            locator: { type: 'PAGE', pageNumber },
            width: rendered.width,
            height: rendered.height,
          })
        } finally {
          page.cleanup()
        }
      }
      return assets
    } finally {
      signal.removeEventListener('abort', abort)
      await loadingTask.destroy()
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DocumentExtractionError) throw error
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }
}

async function renderPdfPage(
  page: PDFPageProxy,
  signal: AbortSignal,
): Promise<{ bytes: Buffer; width: number; height: number }> {
  const baseViewport = page.getViewport({ scale: 1 })
  const scale = boundedPdfScale(baseViewport.width, baseViewport.height)
  const viewport = page.getViewport({ scale })
  const width = boundedDimension(viewport.width)
  const height = boundedDimension(viewport.height)
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  signal.throwIfAborted()
  await page.render({
    canvas: null,
    canvasContext: context as unknown as RenderParameters['canvasContext'],
    viewport,
    background: 'white',
  }).promise
  signal.throwIfAborted()
  return { bytes: canvas.toBuffer('image/jpeg', 0.82), width, height }
}

function boundedPdfScale(width: number, height: number): number {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  }
  const dimensionScale = Math.min(
    MAX_RENDER_DIMENSION / width,
    MAX_RENDER_DIMENSION / height,
    1,
  )
  const pixelScale = Math.sqrt(MAX_RENDER_PIXELS / (width * height))
  const scale = Math.min(dimensionScale, pixelScale, 1)
  if (!Number.isFinite(scale) || scale <= 0)
    throw new DocumentExtractionError('DOCUMENT_LIMIT_EXCEEDED')
  return scale
}

function boundedDimension(value: number): number {
  const dimension = Math.ceil(value)
  if (
    !Number.isSafeInteger(dimension) ||
    dimension <= 0 ||
    dimension > MAX_RENDER_DIMENSION
  ) {
    throw new DocumentExtractionError('DOCUMENT_LIMIT_EXCEEDED')
  }
  return dimension
}

async function extractDocxAssets(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
): Promise<readonly MultimodalAssetCandidate[]> {
  const entries = await unzipPackage(bytes, limits, signal)
  const contentTypes = requiredXml(entries, '[Content_Types].xml')
  if (!contentTypes.includes('wordprocessingml.document.main+xml')) {
    throw new DocumentExtractionError('MIME_MISMATCH')
  }
  const documentXml = requiredXml(entries, 'word/document.xml')
  const relationships = entries.get('word/_rels/document.xml.rels')
  const bindings = imageParagraphBindings(documentXml, relationships)
  return collectPackageMedia(entries, {
    prefix: 'word/media/',
    limits,
    signal,
    excluded: effectBackupLayerPaths('word', documentXml, relationships),
    innerLocator: (path) => {
      const paragraphNumber = bindings.get(path)
      return paragraphNumber
        ? { type: 'PARAGRAPH', paragraphNumber }
        : { type: 'WHOLE_FILE' }
    },
  })
}

async function extractXlsxAssets(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
): Promise<readonly MultimodalAssetCandidate[]> {
  const entries = await unzipPackage(bytes, limits, signal)
  const contentTypes = requiredXml(entries, '[Content_Types].xml')
  if (!contentTypes.includes('spreadsheetml.sheet.main+xml')) {
    throw new DocumentExtractionError('MIME_MISMATCH')
  }
  const excluded = new Set<string>()
  for (const [name, value] of entries.entries()) {
    if (!name.startsWith('xl/drawings/') || !name.endsWith('.xml')) continue
    const directory = name.slice(0, name.lastIndexOf('/'))
    const drawingXml = safeXml(value)
    const drawingRelationships = entries.get(
      `${directory}/_rels/${name.slice(directory.length + 1)}.rels`,
    )
    for (const path of effectBackupLayerPaths(
      directory,
      drawingXml,
      drawingRelationships,
    )) {
      excluded.add(path)
    }
  }
  return collectPackageMedia(entries, {
    prefix: 'xl/media/',
    limits,
    signal,
    excluded,
    innerLocator: () => ({ type: 'WHOLE_FILE' }),
  })
}

/**
 * Shared OOXML media operator. DOCX and XLSX only differ by package prefix and inner locator,
 * so enumeration, ordering, size guards and unsupported-encoding handling live in one place.
 */
async function collectPackageMedia(
  entries: ReadonlyMap<string, Uint8Array>,
  options: {
    readonly prefix: string
    readonly limits: ExtractionLimits
    readonly signal: AbortSignal
    readonly excluded: ReadonlySet<string>
    readonly innerLocator: (path: string) => MultimodalAssetArchiveInnerLocator
  },
): Promise<readonly MultimodalAssetCandidate[]> {
  const { prefix, limits, signal, excluded, innerLocator } = options
  const media = [...entries.entries()]
    .filter(([name]) => name.startsWith(prefix) && !name.endsWith('/'))
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  const assets: MultimodalAssetCandidate[] = []
  for (const [path, imageBytes] of media) {
    signal.throwIfAborted()
    // Editor-generated effect backup layers duplicate a sibling visible image, so they are not
    // independent assets and must never count toward parse coverage.
    if (excluded.has(path)) continue
    if (imageBytes.byteLength > limits.maxInputBytes)
      throw new DocumentExtractionError('INPUT_TOO_LARGE')
    const detectedMimeType = detectContentMime(imageBytes)
    if (!detectedMimeType || !IMAGE_MIME_TYPES.has(detectedMimeType)) {
      // Office packages may legally include WDP/JXR or other media that the current vision
      // transport cannot send. Preserve useful sibling images instead of failing the whole file.
      continue
    }
    assets.push(
      await imageAsset(
        detectedMimeType,
        imageBytes,
        { type: 'ARCHIVE_ENTRY', path, locator: innerLocator(path) },
        signal,
      ),
    )
    await cooperativeCheckpoint(signal)
  }
  return assets
}

/**
 * Resolves package paths that are only referenced as `a14:imgLayer` effect backups. Word and Excel
 * store a pre-effect copy (typically WDP/JXR) beside the rendered image whenever a picture effect
 * is applied; that copy carries no independent product information.
 */
function effectBackupLayerPaths(
  baseDirectory: string,
  xml: string,
  relationshipsBytes: Uint8Array | undefined,
): ReadonlySet<string> {
  const paths = new Set<string>()
  if (!relationshipsBytes) return paths
  const relationships = safeXml(relationshipsBytes)
  const targets = new Map<string, string>()
  for (const match of relationships.matchAll(/<Relationship\b[^>]*>/gu)) {
    const id = attribute(match[0]!, 'Id')
    const target = attribute(match[0]!, 'Target')
    if (id && target) targets.set(id, resolvePackagePath(baseDirectory, target))
  }
  const visible = new Set<string>()
  for (const blip of xml.matchAll(/<a:blip\b[^>]*>/gu)) {
    const relationshipId = attribute(blip[0]!, 'r:embed')
    const path = relationshipId ? targets.get(relationshipId) : undefined
    if (path) visible.add(path)
  }
  for (const layer of xml.matchAll(/<a14:imgLayer\b[^>]*>/gu)) {
    const relationshipId = attribute(layer[0]!, 'r:embed')
    const path = relationshipId ? targets.get(relationshipId) : undefined
    // A backup layer never doubles as a visible image; keep it only when it is exclusively a layer.
    if (path && !visible.has(path)) paths.add(path)
  }
  return paths
}

function imageParagraphBindings(
  documentXml: string,
  relationshipsBytes: Uint8Array | undefined,
): ReadonlyMap<string, number> {
  if (!relationshipsBytes) return new Map()
  const relationships = safeXml(relationshipsBytes)
  const targets = new Map<string, string>()
  for (const match of relationships.matchAll(/<Relationship\b[^>]*>/gu)) {
    const id = attribute(match[0]!, 'Id')
    const target = attribute(match[0]!, 'Target')
    if (id && target) targets.set(id, resolvePackagePath('word', target))
  }
  const bindings = new Map<string, number>()
  let paragraphNumber = 0
  for (const match of documentXml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/gu)) {
    paragraphNumber += 1
    for (const blip of match[0]!.matchAll(/<a:blip\b[^>]*>/gu)) {
      const relationshipId = attribute(blip[0]!, 'r:embed')
      const path = relationshipId ? targets.get(relationshipId) : undefined
      if (path && !bindings.has(path)) bindings.set(path, paragraphNumber)
    }
  }
  return bindings
}

function requiredXml(
  entries: ReadonlyMap<string, Uint8Array>,
  name: string,
): string {
  const bytes = entries.get(name)
  if (!bytes) throw new DocumentExtractionError('INVALID_DOCUMENT')
  return safeXml(bytes)
}

function safeXml(bytes: Uint8Array): string {
  const xml = decodeSafeUtf8(bytes)
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml))
    throw new DocumentExtractionError('INVALID_DOCUMENT')
  return xml
}

function resolvePackagePath(baseDirectory: string, target: string): string {
  const segments = [
    ...baseDirectory.split('/'),
    ...decodeXml(target).replaceAll('\\', '/').split('/'),
  ]
  const output: string[] = []
  for (const segment of segments) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (output.length === 0)
        throw new DocumentExtractionError('INVALID_DOCUMENT')
      output.pop()
    } else {
      output.push(segment)
    }
  }
  return output.join('/')
}

function attribute(tag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = new RegExp(
    `(?:^|\\s)${escaped}=(?:"([^"]*)"|'([^']*)')`,
    'u',
  ).exec(tag)
  return match?.[1] ?? match?.[2]
}

function decodeXml(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([a-f0-9]+)|amp|lt|gt|quot|apos);/giu,
    (entity, decimal: string | undefined, hex: string | undefined) => {
      if (decimal || hex) {
        const codePoint = decimal ? Number(decimal) : Number.parseInt(hex!, 16)
        if (
          !Number.isSafeInteger(codePoint) ||
          codePoint < 0 ||
          codePoint > 0x10ffff
        ) {
          throw new DocumentExtractionError('INVALID_DOCUMENT')
        }
        return String.fromCodePoint(codePoint)
      }
      return (
        (
          {
            '&amp;': '&',
            '&lt;': '<',
            '&gt;': '>',
            '&quot;': '"',
            '&apos;': "'",
          } as const
        )[entity.toLowerCase() as '&amp;'] ?? entity
      )
    },
  )
}

async function imageDimensions(
  mimeType: string,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<{ width: number; height: number } | undefined> {
  if (mimeType === 'image/png') return pngDimensions(bytes)
  if (mimeType === 'image/webp') return webpDimensions(bytes)
  if (mimeType === 'image/jpeg') return jpegDimensions(bytes, signal)
  return undefined
}

function pngDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | undefined {
  if (bytes.byteLength < 33 || ascii(bytes, 0, 8) !== '\x89PNG\r\n\x1a\n')
    return undefined
  let offset = 8
  let dimensions: { width: number; height: number } | undefined
  let hasIdat = false
  let hasIend = false
  while (offset + 12 <= bytes.byteLength) {
    const length = readUint32(bytes, offset)
    const chunkEnd = offset + 12 + length
    if (chunkEnd > bytes.byteLength) return undefined
    if (
      readUint32(bytes, offset + 8 + length) !==
      crc32(bytes, offset + 4, offset + 8 + length)
    )
      return undefined
    const type = ascii(bytes, offset + 4, 4)
    if (type === 'IHDR') {
      if (offset !== 8 || length !== 13 || dimensions) return undefined
      dimensions = positiveDimensions(
        readUint32(bytes, offset + 8),
        readUint32(bytes, offset + 12),
      )
      if (!dimensions) return undefined
    } else if (type === 'IDAT') {
      if (length === 0) return undefined
      hasIdat = true
    } else if (type === 'IEND') {
      if (length !== 0 || hasIend) return undefined
      hasIend = true
      if (chunkEnd !== bytes.byteLength) return undefined
      break
    }
    offset = chunkEnd
  }
  return dimensions && hasIdat && hasIend ? dimensions : undefined
}

async function jpegDimensions(
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<{ width: number; height: number } | undefined> {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
    return undefined
  let offset = 2
  let markers = 0
  while (offset + 9 < bytes.byteLength) {
    if (markers++ > 0 && (markers & 4_095) === 0)
      await cooperativeCheckpoint(signal)
    if (bytes[offset] !== 0xff) return undefined
    const marker = bytes[offset + 1]!
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2
      continue
    }
    const length = readUint16(bytes, offset + 2)
    if (length < 2 || offset + 2 + length > bytes.byteLength) return undefined
    if (
      [
        0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
        0xcf,
      ].includes(marker)
    ) {
      return positiveDimensions(
        readUint16(bytes, offset + 7),
        readUint16(bytes, offset + 5),
      )
    }
    offset += 2 + length
  }
  return undefined
}

function webpDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | undefined {
  if (
    bytes.byteLength < 16 ||
    ascii(bytes, 0, 4) !== 'RIFF' ||
    ascii(bytes, 8, 4) !== 'WEBP'
  )
    return undefined
  const kind = ascii(bytes, 12, 4)
  if (kind === 'VP8X' && bytes.byteLength >= 30) {
    return positiveDimensions(
      readUint24LittleEndian(bytes, 24) + 1,
      readUint24LittleEndian(bytes, 27) + 1,
    )
  }
  if (kind === 'VP8L' && bytes.byteLength >= 25 && bytes[20] === 0x2f) {
    const bits =
      (bytes[21]! |
        (bytes[22]! << 8) |
        (bytes[23]! << 16) |
        (bytes[24]! << 24)) >>>
      0
    return positiveDimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
  }
  if (
    kind === 'VP8 ' &&
    bytes.byteLength >= 30 &&
    bytes[23] === 0x9d &&
    bytes[24] === 0x01 &&
    bytes[25] === 0x2a
  ) {
    return positiveDimensions(
      readUint16LittleEndian(bytes, 26) & 0x3fff,
      readUint16LittleEndian(bytes, 28) & 0x3fff,
    )
  }
  return undefined
}

function positiveDimensions(
  width: number,
  height: number,
): { width: number; height: number } | undefined {
  return width > 0 && height > 0 ? { width, height } : undefined
}

function readUint16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!
}

function readUint16LittleEndian(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0)
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff
  for (let offset = start; offset < end; offset += 1) {
    crc ^= bytes[offset]!
    for (let bit = 0; bit < 8; bit += 1)
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function normalizeMimeType(value: string): string {
  return value.toLowerCase().split(';', 1)[0]!.trim()
}
