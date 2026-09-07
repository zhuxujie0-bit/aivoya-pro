import { type ArchiveBudget, detectContentMime, extractArchive } from './archive.extractor.js'
import {
  appendBoundedSegment,
  DocumentExtractionError,
  resolvedExtractionLimits,
  type ExtractedDocument,
  type ExtractedSegment,
  type ExtractedVisual,
  type ExtractionLimitOverrides,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type ExtractorInput,
  type UnnumberedSegment,
  type UnnumberedVisual,
} from './extractor.types.js'
import { extractMetadata } from './metadata.extractor.js'
import { extractLegacyOffice } from './legacy-office.extractor.js'
import { extractOffice } from './office.extractor.js'
import { extractPdf } from './pdf.extractor.js'
import { validateRasterImage } from './raster-image.validator.js'
import { extractCsv, extractText } from './text.extractor.js'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const DOC = 'application/msword'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const XLS = 'application/vnd.ms-excel'

interface UnnumberedExtraction {
  readonly segments: readonly UnnumberedSegment[]
  readonly visuals?: readonly UnnumberedVisual[]
}

const supportedMimeTypes = new Set([
  'application/pdf',
  DOC,
  DOCX,
  PPTX,
  XLSX,
  XLS,
  'text/plain',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'application/zip',
])

export class DocumentExtractorRegistry {
  readonly limits: ExtractionLimits

  constructor(limits: ExtractionLimitOverrides = {}) {
    this.limits = resolvedExtractionLimits(limits)
  }

  async extract(input: ExtractorInput, signal: AbortSignal): Promise<ExtractedDocument> {
    signal.throwIfAborted()
    const verifiedMimeType = input.verifiedMimeType.toLowerCase().split(';', 1)[0]!.trim()
    if (!supportedMimeTypes.has(verifiedMimeType)) throw new DocumentExtractionError('UNSUPPORTED_MIME')
    const bytes = await readBounded(input.stream, this.limits.maxInputBytes, signal)
    if (bytes.byteLength === 0) throw new DocumentExtractionError('INVALID_DOCUMENT')
    const detectedMimeType = detectContentMime(bytes)
    if (!mimeMatches(verifiedMimeType, detectedMimeType, bytes)) throw new DocumentExtractionError('MIME_MISMATCH')
    const outputBudget: ExtractionOutputBudget = { remainingCharacters: this.limits.maxTotalCharacters }
    const raw = verifiedMimeType === 'application/zip'
      ? await extractArchive(bytes, this.limits, signal, (mimeType, entryBytes, entrySignal, archiveBudget, entryOutputBudget) =>
        this.extractDetectedBytes(mimeType, entryBytes, entrySignal, entryOutputBudget, archiveBudget), outputBudget)
      : await this.extractDetectedBytes(verifiedMimeType, bytes, signal, outputBudget)
    const visuals: readonly ExtractedVisual[] | undefined = raw.visuals === undefined || raw.visuals.length === 0
      ? undefined
      : numberVisuals(raw.visuals)
    return {
      mimeType: verifiedMimeType,
      segments: numberSegments(raw.segments),
      ...(visuals === undefined ? {} : { visuals }),
    }
  }

  private async extractDetectedBytes(
    mimeType: string,
    bytes: Uint8Array,
    signal: AbortSignal,
    outputBudget: ExtractionOutputBudget,
    archiveBudget?: ArchiveBudget,
  ): Promise<UnnumberedExtraction> {
    signal.throwIfAborted()
    if (mimeType === 'text/plain') return { segments: await extractText(bytes, this.limits, outputBudget, signal) }
    if (mimeType === 'text/csv') return { segments: await extractCsv(bytes, this.limits, outputBudget, signal) }
    if (mimeType === 'application/pdf') return { segments: await extractPdf(bytes, this.limits, outputBudget, signal) }
    if (mimeType === DOC || mimeType === XLS) {
      return { segments: await extractLegacyOffice(mimeType, bytes, this.limits, outputBudget, signal) }
    }
    if (mimeType === DOCX || mimeType === PPTX || mimeType === XLSX) {
      return { segments: await extractOffice(mimeType, bytes, this.limits, outputBudget, signal, archiveBudget) }
    }
    if (mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp') {
      validateRasterImage(mimeType, bytes)
      const output: UnnumberedSegment[] = []
      for (const segment of await extractMetadata(mimeType, bytes, signal)) {
        appendBoundedSegment(output, segment, this.limits, outputBudget)
      }
      return {
        segments: output,
        visuals: [{ mimeType, bytes: bytes.slice(), locator: { type: 'VISUAL', visualNumber: 1 } }],
      }
    }
    if (mimeType === 'video/mp4' || mimeType === 'video/quicktime') {
      const output: UnnumberedSegment[] = []
      for (const segment of await extractMetadata(mimeType, bytes, signal)) {
        appendBoundedSegment(output, segment, this.limits, outputBudget)
      }
      return { segments: output }
    }
    throw new DocumentExtractionError('UNSUPPORTED_MIME')
  }
}

function mimeMatches(verifiedMimeType: string, detectedMimeType: string | undefined, bytes: Uint8Array): boolean {
  if (verifiedMimeType === DOC || verifiedMimeType === XLS) {
    return bytes.byteLength >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf
  }
  if (verifiedMimeType === 'text/plain' || verifiedMimeType === 'text/csv') return detectedMimeType === 'text/plain'
  return verifiedMimeType === detectedMimeType
}

async function readBounded(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  const abort = () => { void reader.cancel(signal.reason) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const result = await reader.read()
      signal.throwIfAborted()
      if (result.done) break
      length += result.value.byteLength
      if (length > maxBytes) {
        await reader.cancel('INPUT_TOO_LARGE')
        throw new DocumentExtractionError('INPUT_TOO_LARGE')
      }
      chunks.push(result.value)
    }
  } finally {
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

function numberSegments(segments: readonly UnnumberedSegment[]): readonly ExtractedSegment[] {
  return segments.map((segment, index) => ({
    id: `segment-${String(index + 1).padStart(6, '0')}`,
    text: segment.text,
    locator: segment.locator,
  }))
}

function numberVisuals(visuals: readonly UnnumberedVisual[]): readonly ExtractedVisual[] {
  return visuals.map((visual, index) => ({
    id: `visual-${String(index + 1).padStart(6, '0')}`,
    mimeType: visual.mimeType,
    bytes: visual.bytes,
    locator: visual.locator,
  }))
}
