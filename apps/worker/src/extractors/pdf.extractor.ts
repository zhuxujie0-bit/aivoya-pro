import {
  appendBoundedSegment,
  DocumentExtractionError,
  normalizeWhitespaceBounded,
  type ExtractionLimits,
  type ExtractionOutputBudget,
  type UnnumberedSegment,
} from './extractor.types.js'

export async function extractPdf(
  bytes: Uint8Array,
  limits: ExtractionLimits,
  budget: ExtractionOutputBudget,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  signal.throwIfAborted()
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const loadingTask = getDocument({
      data: bytes.slice(),
      useWorkerFetch: false,
      useWasm: false,
      stopAtErrors: true,
      maxImageSize: 1,
      disableFontFace: true,
      useSystemFonts: true,
      verbosity: 0,
    })
    const abort = () => { void loadingTask.destroy() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const document = await loadingTask.promise
      if (document.numPages > limits.maxPdfPages) throw new DocumentExtractionError('DOCUMENT_LIMIT_EXCEEDED')
      const segments: UnnumberedSegment[] = []
      for (let pageNumber = 1; pageNumber <= document.numPages && budget.remainingCharacters > 0; pageNumber += 1) {
        signal.throwIfAborted()
        const page = await document.getPage(pageNumber)
        const content = await page.getTextContent()
        const text = normalizeWhitespaceBounded(
          content.items.map((item) => ('str' in item ? item.str : '')).join(' '),
          Math.min(limits.maxSegmentCharacters, budget.remainingCharacters),
        )
        if (text) appendBoundedSegment(segments, { text, locator: { type: 'PAGE', pageNumber } }, limits, budget)
        page.cleanup()
      }
      return segments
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
