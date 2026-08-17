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
  warnings: string[]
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
const ENGLISH_NEGATION = /\b(?:no|not|non|never|without|cannot|can't|excluded|unavailable|unsupported)\b/i
const CHINESE_NEGATIONS = [
  '不', '未', '无', '無', '没有', '沒有', '暂不', '暫不', '尚未', '非', '禁止', '不再',
  '不支持', '不支援', '不提供', '不可', '缺少',
] as const
const CLAUSE_BOUNDARY = /[，,、；;。！!？?]+|(?<!\d)\.|\.(?!\d)/
const CERTIFICATION_REFERENCE = /\bcertificat(?:e|ion)s?\b|认证|認證/i
const CERTIFICATION_FIELD = /(?:\bcertifications?\b|认证|認證)\s*[:：]\s*(.+)$/i

const CERTIFICATIONS: { label: string; pattern: RegExp }[] = [
  { label: 'FDA 21 CFR 177.1520', pattern: /\bFDA\s+21\s+CFR\s+177\.1520\b/i },
  // ISO editions are intentionally compared at the certification-family level. The exact edition
  // remains checkable in the cited source segment rather than becoming a second, incompatible label.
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
  const warnings: string[] = []

  readings.push(...readCertifications(segments, warnings))
  readings.push(...readCustomsCodes(segments))
  readings.push(...readCount(segments, warnings, {
    criterion: 'commercial.minimumOrderQuantity',
    pattern: /\b(?:MOQ|minimum\s+order\s+(?:quantity|qty))\b\s*[:-]?\s*([\d][\d.,\s\-–—~～]*)/i,
    label: 'MOQ',
  }))
  readings.push(...readCount(segments, warnings, {
    criterion: 'commercial.annualCapacity',
    pattern: /\bannual\s+(?:capacity|output|production)\b\s*[:-]?\s*([\d][\d.,\s\-–—~～]*)/i,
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
    warnings: [...new Set(warnings)].sort(compareCodeUnits),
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

function readCertifications(segments: readonly ExtractedSegment[], warnings: string[]): Reading[] {
  const clauses = splitIntoClauses(segments)
  const denied = new Set<string>()
  const found = new Map<string, string[]>()
  warnAboutUnrecognizedCertificationItems(segments, warnings)
  for (const [index, clause] of clauses.entries()) {
    for (const certification of CERTIFICATIONS) {
      if (!certification.pattern.test(clause.text)) continue
      if (isNegated(clause.text) || hasAdjacentGenericCertificationDenial(clauses, index)) {
        denied.add(certification.label)
        continue
      }
      found.set(certification.label, [...(found.get(certification.label) ?? []), clause.segmentId])
    }
  }
  for (const label of denied) found.delete(label)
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

function warnAboutUnrecognizedCertificationItems(
  segments: readonly ExtractedSegment[],
  warnings: string[],
): void {
  for (const segment of segments) {
    const field = CERTIFICATION_FIELD.exec(segment.text)?.[1]
    if (!field) continue
    for (const item of field.split(/[,\u3001;；]/).map((part) => part.trim()).filter(Boolean)) {
      if (CERTIFICATIONS.some((certification) => certification.pattern.test(item))) continue
      warnings.push(`capabilities.certifications: unrecognized certification item "${item}" was not accepted.`)
    }
  }
}

function readCustomsCodes(segments: readonly ExtractedSegment[]): Reading[] {
  const codes = new Map<string, string[]>()
  for (const segment of segments) {
    // Only a labelled code counts. A bare six-digit run in a catalogue is as likely to be a part
    // number, and guessing which would put an invented customs code into the record.
    const matches = segment.text.matchAll(/\bHS(?:\s?code)?\b\s*[:-]?\s*((?:\d{6,10}(?!\d))(?:\s*[,/]\s*\d{6,10}(?!\d))*)/gi)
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
  warnings: string[],
  rule: { criterion: XiweiProductObservation['criterion']; pattern: RegExp; label: string },
): Reading[] {
  for (const segment of segments) {
    const match = rule.pattern.exec(segment.text)
    if (!match) continue
    const raw = match[1]?.trim()
    if (raw && /[.\-–—~～]/.test(raw)) {
      warnings.push(`${rule.criterion}: ambiguous numeric notation "${raw}" was not accepted.`)
      continue
    }
    const count = toCount(raw)
    if (count === undefined) {
      if (raw) warnings.push(`${rule.criterion}: invalid or ambiguous numeric notation "${raw}" was not accepted.`)
      continue
    }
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
    const english = /\blead\s?time\b\s*[:-]?\s*(\d+)\s*(?:[-–~]\s*(\d+))?\s*((?:working|business)\s+)?days?\b/i.exec(segment.text)
    const chinese = /(?:交期|交货期|交貨期)\s*[：:]?\s*(\d+)\s*(?:[-–~～至到]\s*(\d+))?\s*个?\s*(工作日|天)/.exec(segment.text)
    const match = english ?? chinese
    if (!match) continue
    const minimum = Number(match[1])
    // A single figure is a promise of one duration, so it bounds the range from both sides rather
    // than being read as an open-ended "at least".
    const maximum = match[2] === undefined ? minimum : Number(match[2])
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum < minimum) continue
    const isWorkingDays = english ? english[3] !== undefined : chinese?.[3] === '工作日'
    const dayLabel = isWorkingDays ? 'working days' : 'days'
    return [{
      criterion: 'commercial.leadTimeDays',
      value: { minimum, maximum },
      reason: minimum === maximum
        ? `The document states a lead time of ${minimum} ${dayLabel}.`
        : `The document states a lead time of ${minimum}-${maximum} ${dayLabel}.`,
      confidence: 0.85,
      segmentIds: [segment.segmentId],
    }]
  }
  return []
}

function readServices(segments: readonly ExtractedSegment[]): Reading[] {
  const readings: Reading[] = []
  const clauses = splitIntoClauses(segments)
  for (const service of SERVICE_CRITERIA) {
    const citing = clauses.filter((clause) => service.pattern.test(clause.text))
    if (citing.length === 0) continue
    // A denial anywhere the term appears is enough to stop. Saying "offered" when the page said
    // "not offered" is the worst failure available here, so ambiguity resolves to silence.
    if (citing.some((clause) => isNegated(clause.text))) continue
    readings.push({
      criterion: service.criterion,
      value: true,
      reason: `The document offers ${service.label}.`,
      confidence: 0.8,
      segmentIds: citing.map((clause) => clause.segmentId),
    })
  }
  return readings
}

function toCount(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const isPlain = /^\d+$/.test(raw)
  const hasGroupedCommas = /^\d{1,3}(?:,\d{3})+$/.test(raw)
  const hasGroupedSpaces = /^\d{1,3}(?:\s\d{3})+$/.test(raw)
  if (!isPlain && !hasGroupedCommas && !hasGroupedSpaces) return undefined
  const digits = raw.replace(/[,\s]/g, '')
  const value = Number(digits)
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

interface ExtractedClause {
  text: string
  segmentId: string
}

function splitIntoClauses(segments: readonly ExtractedSegment[]): ExtractedClause[] {
  return segments.flatMap((segment) => segment.text
    .split(CLAUSE_BOUNDARY)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ text, segmentId: segment.segmentId })))
}

function isNegated(text: string): boolean {
  return ENGLISH_NEGATION.test(text) || CHINESE_NEGATIONS.some((negation) => text.includes(negation))
}

function hasAdjacentGenericCertificationDenial(clauses: readonly ExtractedClause[], index: number): boolean {
  return [clauses[index - 1], clauses[index + 1]].some((clause) => {
    if (!clause || !isNegated(clause.text) || !CERTIFICATION_REFERENCE.test(clause.text)) return false
    return !CERTIFICATIONS.some((certification) => certification.pattern.test(clause.text))
  })
}
