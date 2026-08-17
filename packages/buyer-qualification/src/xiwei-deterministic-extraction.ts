import type { XiweiProductObservation } from '@aivoya/contracts'

/**
 * A deterministic reading of a product document.
 *
 * The extraction Skill consumes observations the way the discovery Skill consumes a provider's rows:
 * as something a provider returned, which it then normalises, binds to evidence and fingerprints.
 * In production that provider is a model. Until now the only thing that ever produced observations
 * was a hand-written test file, which meant nothing could show that the Skill's output follows the
 * document rather than the fixture.
 *
 * This is the tier that closes that: rules over the extracted text, no model, every reading pointing
 * back at the characters it came from. It reads only what a document states plainly. It is not a
 * substitute for the model tier — it is the tier you can check.
 */

export const DETERMINISTIC_EXTRACTION_MODEL_VERSION = 'xiwei-deterministic-extraction/1'
export const DETERMINISTIC_EXTRACTION_PROMPT_VERSION = 'none/1'

export interface ExtractedSegment {
  segmentId: string
  text: string
  startOffset: number
  endOffset: number
}

export interface DeterministicExtraction {
  segments: ExtractedSegment[]
  observations: XiweiProductObservation[]
  modelVersion: string
  promptVersion: string
}

export interface ExtractProductObservationsInput {
  documentText: string
  asOf: string
}

interface Reading {
  criterion: XiweiProductObservation['criterion']
  value: unknown
  reason: string
  confidence: number
  segmentIds: string[]
}

/** Phrasings that turn a mention into a denial. Finding the word is not the same as it being true. */
const NEGATION = /\b(?:no|not|non|never|without|cannot|can't|excluded|unavailable|unsupported)\b/i

const CERTIFICATIONS: { label: string; pattern: RegExp }[] = [
  { label: 'ISO 9001', pattern: /\bISO\s?9001\b/i },
  { label: 'ISO 14001', pattern: /\bISO\s?14001\b/i },
  { label: 'ISO 45001', pattern: /\bISO\s?45001\b/i },
  { label: 'IATF 16949', pattern: /\bIATF\s?16949\b/i },
  { label: 'CE', pattern: /\bCE\s?(?:mark(?:ed|ing)?|certifie[d]?)\b/i },
  { label: 'RoHS', pattern: /\bRoHS\b/i },
  { label: 'REACH', pattern: /\bREACH\b/ },
  { label: 'UL', pattern: /\bUL\s?(?:listed|certified|recognized)\b/i },
  { label: 'FDA', pattern: /\bFDA\s?(?:approved|registered|compliant)\b/i },
  { label: 'FCC', pattern: /\bFCC\s?(?:certified|compliant)\b/i },
]

const SERVICE_CRITERIA: { criterion: XiweiProductObservation['criterion']; pattern: RegExp; label: string }[] = [
  { criterion: 'capabilities.oem', pattern: /\bOEM\b/i, label: 'OEM' },
  { criterion: 'capabilities.odm', pattern: /\bODM\b/i, label: 'ODM' },
  { criterion: 'capabilities.privateLabel', pattern: /\bprivate[\s-]?label(?:ling|ing)?\b/i, label: 'private label' },
]

export function extractProductObservations(input: ExtractProductObservationsInput): DeterministicExtraction {
  const segments = splitIntoSegments(input.documentText)
  const readings: Reading[] = []

  readings.push(...readCertifications(segments))
  readings.push(...readCustomsCodes(segments))
  readings.push(...readCount(segments, {
    criterion: 'commercial.minimumOrderQuantity',
    pattern: /\b(?:MOQ|minimum\s+order\s+(?:quantity|qty))\b\s*[:-]?\s*([\d,\s]+)/i,
    label: 'MOQ',
  }))
  readings.push(...readCount(segments, {
    criterion: 'commercial.annualCapacity',
    pattern: /\bannual\s+(?:capacity|output|production)\b\s*[:-]?\s*([\d,\s]+)/i,
    label: 'annual capacity',
  }))
  readings.push(...readLeadTime(segments))
  readings.push(...readServices(segments))

  const observations = readings
    .map((reading): XiweiProductObservation => ({
      criterion: reading.criterion,
      assertionKind: 'VALUE',
      value: reading.value,
      reason: reading.reason,
      confidence: reading.confidence,
      segmentIds: [...new Set(reading.segmentIds)].sort(compareCodeUnits),
    }))
    .sort((left, right) => compareCodeUnits(left.criterion, right.criterion))

  return {
    segments,
    observations,
    modelVersion: DETERMINISTIC_EXTRACTION_MODEL_VERSION,
    promptVersion: DETERMINISTIC_EXTRACTION_PROMPT_VERSION,
  }
}

/**
 * One segment per non-empty line, carrying the offsets it occupies in the document. Offsets are what
 * make a citation checkable: a reader can slice the original and see the same words back.
 */
function splitIntoSegments(documentText: string): ExtractedSegment[] {
  const segments: ExtractedSegment[] = []
  let offset = 0
  let index = 0
  for (const line of documentText.split('\n')) {
    const trimmedStart = line.length - line.trimStart().length
    const text = line.trim()
    if (text) {
      const startOffset = offset + trimmedStart
      segments.push({
        segmentId: `segment-${String(index).padStart(4, '0')}`,
        text,
        startOffset,
        endOffset: startOffset + text.length,
      })
      index += 1
    }
    offset += line.length + 1
  }
  return segments
}

function readCertifications(segments: readonly ExtractedSegment[]): Reading[] {
  const found = new Map<string, string[]>()
  for (const segment of segments) {
    if (NEGATION.test(segment.text)) continue
    for (const certification of CERTIFICATIONS) {
      if (!certification.pattern.test(segment.text)) continue
      found.set(certification.label, [...(found.get(certification.label) ?? []), segment.segmentId])
    }
  }
  if (found.size === 0) return []
  const labels = [...found.keys()].sort(compareCodeUnits)
  return [{
    criterion: 'capabilities.certifications',
    value: labels,
    reason: `The document names ${labels.join(', ')} as held certifications.`,
    confidence: 0.9,
    segmentIds: [...found.values()].flat(),
  }]
}

function readCustomsCodes(segments: readonly ExtractedSegment[]): Reading[] {
  const codes = new Map<string, string[]>()
  for (const segment of segments) {
    // Only a labelled code counts. A bare six-digit run in a catalogue is as likely to be a part
    // number, and guessing which would put an invented customs code into the record.
    const matches = segment.text.matchAll(/\bHS(?:\s?code)?\b\s*[:-]?\s*((?:\d{6,10})(?:\s*[,/]\s*\d{6,10})*)/gi)
    for (const match of matches) {
      for (const code of match[1]!.split(/[,/]/).map((part) => part.trim()).filter(Boolean)) {
        codes.set(code, [...(codes.get(code) ?? []), segment.segmentId])
      }
    }
  }
  if (codes.size === 0) return []
  const values = [...codes.keys()].sort(compareCodeUnits)
  return [{
    criterion: 'identity.hsCodes',
    value: values,
    reason: `The document states customs code ${values.join(', ')}.`,
    confidence: 0.9,
    segmentIds: [...codes.values()].flat(),
  }]
}

function readCount(
  segments: readonly ExtractedSegment[],
  rule: { criterion: XiweiProductObservation['criterion']; pattern: RegExp; label: string },
): Reading[] {
  for (const segment of segments) {
    const match = rule.pattern.exec(segment.text)
    if (!match) continue
    const count = toCount(match[1])
    if (count === undefined) continue
    return [{
      criterion: rule.criterion,
      value: count,
      reason: `The document states ${rule.label} ${count}.`,
      confidence: 0.9,
      segmentIds: [segment.segmentId],
    }]
  }
  return []
}

function readLeadTime(segments: readonly ExtractedSegment[]): Reading[] {
  for (const segment of segments) {
    const match = /\blead\s?time\b\s*[:-]?\s*(\d+)\s*(?:[-–~]\s*(\d+))?\s*(?:working\s+|business\s+)?days?\b/i.exec(segment.text)
    if (!match) continue
    const minimum = Number(match[1])
    // A single figure is a promise of one duration, so it bounds the range from both sides rather
    // than being read as an open-ended "at least".
    const maximum = match[2] === undefined ? minimum : Number(match[2])
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum < minimum) continue
    return [{
      criterion: 'commercial.leadTimeDays',
      value: { minimum, maximum },
      reason: minimum === maximum
        ? `The document states a lead time of ${minimum} days.`
        : `The document states a lead time of ${minimum}-${maximum} days.`,
      confidence: 0.85,
      segmentIds: [segment.segmentId],
    }]
  }
  return []
}

function readServices(segments: readonly ExtractedSegment[]): Reading[] {
  const readings: Reading[] = []
  for (const service of SERVICE_CRITERIA) {
    const citing = segments.filter((segment) => service.pattern.test(segment.text))
    if (citing.length === 0) continue
    // A denial anywhere the term appears is enough to stop. Saying "offered" when the page said
    // "not offered" is the worst failure available here, so ambiguity resolves to silence.
    if (citing.some((segment) => NEGATION.test(segment.text))) continue
    readings.push({
      criterion: service.criterion,
      value: true,
      reason: `The document offers ${service.label}.`,
      confidence: 0.8,
      segmentIds: citing.map((segment) => segment.segmentId),
    })
  }
  return readings
}

function toCount(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const digits = raw.replace(/[,\s]/g, '')
  if (!/^\d+$/.test(digits)) return undefined
  const value = Number(digits)
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
