import { type ArchiveBudget, detectContentMime, extractArchive } from './archive.extractor.js'
import {
  appendBoundedSegment,
  DocumentExtractionError,
  resolvedExtractionLimits,
  type ExtractedDocument,
  type ExtractedSegment,
  type ExtractionLimitOverrides,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type ExtractorInput,
  type UnnumberedSegment,
} from './extractor.types.js'
import { extractMetadata } from './metadata.extractor.js'
import { extractOffice } from './office.extractor.js'
import { extractPdf } from './pdf.extractor.js'
import { extractCsv, extractText } from './text.extractor.js'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const supportedMimeTypes = new Set([
  'application/pdf',
  DOCX,
  PPTX,
  XLSX,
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
    if (!mimeMatches(verifiedMimeType, detectedMimeType)) throw new DocumentExtractionError('MIME_MISMATCH')
    const outputBudget: ExtractionOutputBudget = { remainingCharacters: this.limits.maxTotalCharacters }
    const rawSegments = verifiedMimeType === 'application/zip'
      ? await extractArchive(bytes, this.limits, signal, (mimeType, entryBytes, entrySignal, archiveBudget, entryOutputBudget) =>
        this.extractDetectedBytes(mimeType, entryBytes, entrySignal, entryOutputBudget, archiveBudget), outputBudget)
      : await this.extractDetectedBytes(verifiedMimeType, bytes, signal, outputBudget)
    return { mimeType: verifiedMimeType, segments: numberSegments(rawSegments) }
  }

  private async extractDetectedBytes(
    mimeType: string,
    bytes: Uint8Array,
    signal: AbortSignal,
    outputBudget: ExtractionOutputBudget,
    archiveBudget?: ArchiveBudget,
  ): Promise<readonly UnnumberedSegment[]> {
    signal.throwIfAborted()
    if (mimeType === 'text/plain') return extractText(bytes, this.limits, outputBudget, signal)
    if (mimeType === 'text/csv') return extractCsv(bytes, this.limits, outputBudget, signal)
    if (mimeType === 'application/pdf') return extractPdf(bytes, this.limits, outputBudget, signal)
    if (mimeType === DOCX || mimeType === PPTX || mimeType === XLSX) {
      return extractOffice(mimeType, bytes, this.limits, outputBudget, signal, archiveBudget)
    }
    if (mimeType.startsWith('image/') || mimeType === 'video/mp4' || mimeType === 'video/quicktime') {
      const output: UnnumberedSegment[] = []
      for (const segment of await extractMetadata(mimeType, bytes, signal)) {
        appendBoundedSegment(output, segment, this.limits, outputBudget)
      }
      return output
    }
    throw new DocumentExtractionError('UNSUPPORTED_MIME')
  }
}

function mimeMatches(verifiedMimeType: string, detectedMimeType: string | undefined): boolean {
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
