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
const CERTIFICATION_REFERENCE = /\bcertificat\w*\b|认证|認證|资质|資質/i
const CERTIFICATION_FIELD = /(?:\bcertifications?\b|认证|認證|资质|資質)\s*[:：]\s*(.*)$/i

const SERVICE_CRITERIA: { criterion: XiweiProductObservation['criterion']; pattern: RegExp; label: string }[] = [
  { criterion: 'capabilities.oem', pattern: /\bOEM\b/i, label: 'OEM' },
  { criterion: 'capabilities.odm', pattern: /\bODM\b/i, label: 'ODM' },
  { criterion: 'capabilities.privateLabel', pattern: /\bprivate[\s-]?label(?:ling|ing)?\b/i, label: 'private label' },
]

export function extractProductObservations(input: ExtractProductObservationsInput): DeterministicExtraction {
  const segments = splitIntoSegments(input.documentText)
  const readings: Reading[] = []
  const warnings: string[] = []

  readings.push(...readCertifications(input.documentText, segments, warnings))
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

/**
 * Certifications, read mention by mention.
 *
 * A document names a certification in one place and says what is true of it in another: the same
 * "ISO 9001" is held in one phrase, expired in the next, and a part number in a third. So the unit
 * of reading here is the mention, not the label — each occurrence is located, then read against the
 * phrase it sits in. A mention becomes a held certification only where that phrase asserts it. Every
 * other mention is refused out loud, because a refusal that leaves no warning behind is
 * indistinguishable from never having read the document at all.
 */
function readCertifications(
  documentText: string,
  segments: readonly ExtractedSegment[],
  warnings: string[],
): Reading[] {
  const scopes = splitIntoReadingScopes(documentText, segments)
  const listedSegmentIds = findCertificationListBlocks(documentText, segments)
  const textBySegmentId = new Map(segments.map((segment) => [segment.segmentId, segment.text]))
  const mentions = findCertificationMentions(scopes, listedSegmentIds, textBySegmentId)

  const held = new Map<string, string[]>()
  const heldSegmentIds = new Set<string>()
  const spokenSegmentIds = new Set<string>()

  for (const mention of mentions) {
    const scope = scopes[mention.scopeIndex]!
    const status = readCertificationStatus(mention, scopes, mentions, textBySegmentId)
    if (status.accepted) {
      held.set(mention.label, [...(held.get(mention.label) ?? []), scope.segmentId])
      heldSegmentIds.add(scope.segmentId)
    }
    if (status.note) {
      warnings.push(status.accepted
        ? `capabilities.certifications: "${mention.label}" is held only as far as the document limits it — ${status.note}: "${status.evidence}"`
        : `capabilities.certifications: "${mention.text}" was not read as a held certification — ${status.note}: "${status.evidence}"`)
      spokenSegmentIds.add(scope.segmentId)
    }
  }

  warnAboutCertificationTextItCouldNotRead(
    documentText,
    segments,
    listedSegmentIds,
    heldSegmentIds,
    spokenSegmentIds,
    warnings,
  )

  if (held.size === 0) return []
  const labels = [...held.keys()].sort(compareCodeUnits)
  return [{
    criterion: 'capabilities.certifications',
    value: labels,
    reason: `The document names ${labels.join(', ')} as held certifications.`,
    confidence: 0.9,
    segmentIds: [...held.values()].flat(),
  }]
}

/**
 * Standards bodies and compliance regimes whose numbering this reader can name. A designation is a
 * body plus the number that body assigned, and it is the shape that is recognised here rather than a
 * list of full designations: a list can only ever hold the ones somebody already met, so JIS G4304
 * and EN 10204 3.1 would stay invisible until the day a document is lost for want of an entry.
 */
const CERTIFICATION_BODIES = [
  'ISO/IEC', 'ISO', 'IEC', 'EN', 'GB/T', 'GB', 'JIS', 'ASTM', 'ASME', 'AISI', 'SAE',
  'DIN', 'ANSI', 'IATF', 'OHSAS', 'NSF', 'PED', 'UL',
] as const

/** Compliance regimes that identify themselves without a number. */
const COMPLIANCE_MARKS = ['CE', 'RoHS', 'REACH', 'FDA', 'FCC', 'WEEE', 'UL'] as const

/**
 * Two letters are also an ordinary abbreviation, and a document that says "per ISO container" or
 * prints "CE" on a carton is not claiming anything. These marks are read only where the surrounding
 * line is talking about certification; the longer names identify nothing else and need no such gate.
 */
const MARKS_NEEDING_CERTIFICATION_CONTEXT = new Set<string>(['CE', 'UL'])

/** Letter prefixes, dotted parts, dashed parts and slashed parts: A240/A240M, 4806.7, 60601-1-2. */
const DESIGNATION_NUMBER = String.raw`[A-Z]{0,2}\d{1,6}(?:\.\d+)*(?:-\d+(?:\.\d+)*)*[A-Z]{0,3}(?:/[A-Z0-9]+)*`
/** A grade written as a second token. Dropping it would report EN 10204 where the document said 3.1. */
const DESIGNATION_GRADE = String.raw`(?:[ \t](?:\d+\.\d+|[A-Z]-?\d+[A-Z]?))?`

const CERTIFICATION_MENTION_SOURCE = [
  String.raw`\b(?<cfr>(?:FDA[ \t]+)?21[ \t]+CFR[ \t]+\d+(?:\.\d+)?)`,
  String.raw`\b(?<body>${asAlternation(CERTIFICATION_BODIES)})[ \t-]?(?<number>${DESIGNATION_NUMBER})(?<grade>${DESIGNATION_GRADE})`,
  String.raw`\b(?<mark>${asAlternation(COMPLIANCE_MARKS)})\b(?:[ \t](?<markVersion>\d+\.\d+))?`,
].join('|')

/**
 * Designations are proper names and documents write them in capitals, so the default reading is
 * case-sensitive — that alone keeps "16 GB 3200" and a lowercase "ce" out. Where the line is already
 * talking about certification the casing carries no such weight, and the lenient reading applies.
 */
const CERTIFICATION_MENTION = new RegExp(CERTIFICATION_MENTION_SOURCE, 'g')
const CERTIFICATION_MENTION_IN_CONTEXT = new RegExp(CERTIFICATION_MENTION_SOURCE, 'gi')

const CANONICAL_DESIGNATION_LABELS = new Map(
  [...CERTIFICATION_BODIES, ...COMPLIANCE_MARKS].map((name) => [name.toUpperCase(), name]),
)

const CERTIFICATION_CONTEXT =
  /certificat|complian|complies|conform|\bmark(?:ed|ing)?\b|\blisted\b|\bapproved\b|\bregistered\b|\baccredit|认证|認證|资质|資質|合规|合規|符合|取得|通过|通過|持有|获得|獲得|标志|標誌|指令|认可|認可/i

/** Columns and cells are boundaries too: a tab-separated row is three statements, not one. */
const CERTIFICATION_SCOPE_BOUNDARY = new RegExp(`${CLAUSE_BOUNDARY.source}|[|｜\\t]+|[ ]{2,}`)

interface ReadingScope {
  text: string
  segmentId: string
  /** True where a blank line separates this scope from the one before, which ends any adjacency. */
  separatedFromPrevious: boolean
}

interface CertificationMention {
  label: string
  text: string
  kind: 'designation' | 'mark'
  scopeIndex: number
}

interface CertificationStatus {
  accepted: boolean
  note?: string
  evidence?: string
}

function asAlternation(names: readonly string[]): string {
  return [...names]
    .sort((left, right) => right.length - left.length || compareCodeUnits(left, right))
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
}

function splitIntoReadingScopes(
  documentText: string,
  segments: readonly ExtractedSegment[],
): ReadingScope[] {
  const scopes: ReadingScope[] = []
  let previousEnd: number | undefined
  for (const segment of segments) {
    const separated = previousEnd === undefined
      || /\n\s*\n/.test(documentText.slice(previousEnd, segment.startOffset))
    previousEnd = segment.endOffset
    const parts = segment.text.split(CERTIFICATION_SCOPE_BOUNDARY).map((part) => part.trim()).filter(Boolean)
    for (const [partIndex, text] of parts.entries()) {
      scopes.push({ text, segmentId: segment.segmentId, separatedFromPrevious: separated && partIndex === 0 })
    }
  }
  return scopes
}

/**
 * A field label can open a list that runs on for several lines, and the lines under it carry no
 * label of their own. Without this, a bullet reading "- CE" is a stray pair of letters.
 */
function findCertificationListBlocks(
  documentText: string,
  segments: readonly ExtractedSegment[],
): Set<string> {
  const listed = new Set<string>()
  for (const [index, segment] of segments.entries()) {
    if (!CERTIFICATION_FIELD.test(segment.text)) continue
    listed.add(segment.segmentId)
    for (let next = index + 1; next < segments.length; next += 1) {
      const previous = segments[next - 1]!
      const candidate = segments[next]!
      if (/\n\s*\n/.test(documentText.slice(previous.endOffset, candidate.startOffset))) break
      if (readDesignations(candidate.text, true).length === 0) break
      listed.add(candidate.segmentId)
    }
  }
  return listed
}

interface FoundDesignation {
  label: string
  text: string
  kind: 'designation' | 'mark'
}

function readDesignations(text: string, lenient: boolean): FoundDesignation[] {
  const pattern = lenient ? CERTIFICATION_MENTION_IN_CONTEXT : CERTIFICATION_MENTION
  pattern.lastIndex = 0
  const found: FoundDesignation[] = []
  for (const match of text.matchAll(pattern)) {
    const groups = match.groups ?? {}
    if (groups.cfr !== undefined) {
      const citation = groups.cfr.replace(/^FDA[ \t]+/i, '').replace(/[ \t]+/g, ' ').toUpperCase()
      found.push({ label: `FDA ${citation}`, text: match[0], kind: 'designation' })
      continue
    }
    if (groups.body !== undefined && groups.number !== undefined) {
      const body = CANONICAL_DESIGNATION_LABELS.get(groups.body.toUpperCase())
      if (!body) continue
      const grade = groups.grade ? ` ${groups.grade.trim().toUpperCase()}` : ''
      found.push({
        label: `${body} ${dropEditionYear(groups.number.toUpperCase())}${grade}`,
        text: match[0],
        kind: 'designation',
      })
      continue
    }
    if (groups.mark !== undefined) {
      const mark = CANONICAL_DESIGNATION_LABELS.get(groups.mark.toUpperCase())
      if (!mark) continue
      found.push({
        label: groups.markVersion ? `${mark} ${groups.markVersion}` : mark,
        text: match[0],
        kind: 'mark',
      })
    }
  }
  return found
}

/**
 * GB/T 19001-2016 and GB/T 19001 are the same certification in two editions. The edition stays
 * checkable in the cited segment rather than becoming a second, incompatible label — but only a
 * trailing year is an edition, so IEC 60601-1-2 keeps every part of its number.
 */
function dropEditionYear(designationNumber: string): string {
  return designationNumber.replace(/[-/](?:19|20)\d\d$/, '')
}

function findCertificationMentions(
  scopes: readonly ReadingScope[],
  listedSegmentIds: ReadonlySet<string>,
  textBySegmentId: ReadonlyMap<string, string>,
): CertificationMention[] {
  const mentions: CertificationMention[] = []
  for (const [scopeIndex, scope] of scopes.entries()) {
    const line = textBySegmentId.get(scope.segmentId) ?? scope.text
    const inContext = CERTIFICATION_CONTEXT.test(line) || listedSegmentIds.has(scope.segmentId)
    for (const found of readDesignations(scope.text, inContext)) {
      if (!inContext && found.kind === 'mark' && MARKS_NEEDING_CERTIFICATION_CONTEXT.has(found.label.split(' ')[0]!)) {
        continue
      }
      mentions.push({ ...found, scopeIndex })
    }
  }
  return mentions
}

/**
 * A designation can appear without anything being claimed: as a part number, as printed wording, as
 * the method a measurement followed, or as what somebody else asks for.
 */
const NOT_A_CLAIM_RULES: { pattern: RegExp; reads: 'phrase' | 'line'; note: string }[] = [
  {
    pattern: /\bfor\s+(?:reference|illustration)\s+only\b|仅供参考|僅供參考/i,
    reads: 'line',
    note: 'the document marks the wording as reference only',
  },
  {
    pattern: /\bpart\s+(?:no\.?|numbers?)\b|\bmodel\s+(?:no\.?|numbers?)\b|料号|料號|型号为|型號為/i,
    reads: 'line',
    note: 'the document says the designation is a part or model number',
  },
  {
    pattern: /\b(?:customers?|clients?|buyers?|suppliers?)\b[^.]{0,40}\b(?:require[sd]?|request|expect|ask\s+for)\b|(?:客户|客戶|买家|買家|采购方|採購方)[^。]{0,20}(?:要求|指定)/i,
    reads: 'phrase',
    note: 'the document attributes the requirement to someone other than itself',
  },
]

/** "measured per ISO 4287" names the method, not a certificate — unless the phrase also claims one. */
const METHOD_REFERENCE =
  /\b(?:measured|tested|inspected|checked|sampled)\b[^.]{0,24}\b(?:per|to|against|according\s+to|in\s+accordance\s+with)\b|(?:按|依|依照|参照|參照)[^。]{0,20}(?:检测|檢測|测量|測量|试验|試驗|检验|檢驗)/i
const CERTIFICATION_CLAIM =
  /certificat|complian|complies|conform|\bapproved\b|\blisted\b|\bregistered\b|\bholds?\b|\bheld\b|认证|認證|证书|證書|合规|合規|符合|取得|通过|通過|持有|获得|獲得/i

/** What a document says about a certification it names, beyond naming it. */
const CERTIFICATION_STATUS_RULES: { pattern: RegExp; note: string }[] = [
  {
    pattern: /\bsuperseded\b|\bobsolete\b|\bwithdrawn\b|已被取代|已作废|已作廢|已废止|已廢止/i,
    note: 'the document marks that edition as superseded',
  },
  {
    pattern: /\bexpired\b|\blapsed\b|\bnot\s+yet\s+renewed\b|\bawaiting\s+renewal\b|已过期|已過期|过期|過期|已失效|失效|已到期/i,
    note: 'the document says the certificate is no longer current',
  },
  {
    pattern: /\bin\s+progress\b|\bunder\s+application\b|\bbeing\s+applied\b|\bpending\b|\bapplying\s+for\b|正在申请|正在申請|申请中|申請中|正在办理|正在辦理|办理中|辦理中|正在换证|正在換證|审核中|審核中/i,
    note: 'the document says the certification is still being applied for',
  },
  {
    pattern: /\bplan(?:s|ned|ning)?\s+to\b|\bintend(?:s|ed)?\s+to\b|\bwill\s+(?:obtain|apply|introduce)\b|计划|計劃|拟于|擬於|预计取得|預計取得|将于|將於/i,
    note: 'the document states an intention rather than a certification it holds',
  },
  {
    pattern: /\bnot\s+applicable\b|\bn\/a\b|不适用|不適用/i,
    note: 'the document says it does not apply to this product',
  },
]

/**
 * "不含 RoHS 限制物质" carries a negation and still asserts compliance: what is denied is the
 * presence of a substance, not the holding of a certificate. The difference is which predicate the
 * negation governs — containing a material, or holding a certification — so that is what is tested,
 * rather than whether the word 不 occurs. "we do not rely on ISO 9001 alone" stays a denial.
 */
const NEGATED_CONTAINMENT =
  /(?:不|未|无|無|沒|没)\s*(?:含有?|使用|添加|采用|採用)|\b(?:free\s+(?:from|of)|does\s+not\s+contain|do\s+not\s+contain|without)\b/i
const RESTRICTED_SUBSTANCE =
  /物质|物質|成分|材料|化学|化學|重金属|重金屬|\bSVHC\b|\bsubstances?\b|\bmaterials?\b|\bchemicals?\b/i

/** A denial can sit in its own sentence and point back at the certification named before it. */
const ANAPHORIC_CERTIFICATION_REFERENCE =
  /\b(?:this|that|these|those|the)\s+(?:certificat\w*|approval|standard)s?\b|(?:该|該|此|上述|本)\s*(?:认证|認證|证书|證書|资质|資質)/i

/** The certification is held, but not for everything the document is about. */
const CERTIFICATION_SCOPE_LIMIT =
  /\bonly\b|\bcertain\s+models?\b|\bselected\s+models?\b|仅|僅|部分(?:型号|型號|产品|產品|规格|規格)/i

function readCertificationStatus(
  mention: CertificationMention,
  scopes: readonly ReadingScope[],
  mentions: readonly CertificationMention[],
  textBySegmentId: ReadonlyMap<string, string>,
): CertificationStatus {
  const scope = scopes[mention.scopeIndex]!
  const phrase = scope.text
  const line = textBySegmentId.get(scope.segmentId) ?? phrase

  for (const rule of NOT_A_CLAIM_RULES) {
    const evidence = rule.reads === 'line' ? line : phrase
    if (rule.pattern.test(evidence)) return { accepted: false, note: rule.note, evidence }
  }
  if (METHOD_REFERENCE.test(phrase) && !CERTIFICATION_CLAIM.test(phrase)) {
    return { accepted: false, note: 'the designation names the method a measurement followed', evidence: phrase }
  }
  for (const rule of CERTIFICATION_STATUS_RULES) {
    if (rule.pattern.test(phrase)) return { accepted: false, note: rule.note, evidence: phrase }
  }
  if (isNegated(phrase) && !(NEGATED_CONTAINMENT.test(phrase) && RESTRICTED_SUBSTANCE.test(phrase))) {
    return { accepted: false, note: 'the phrase denies it rather than asserting it', evidence: phrase }
  }
  const denial = findAnaphoricDenial(mention, scopes, mentions)
  if (denial !== undefined) {
    return { accepted: false, note: 'the neighbouring sentence denies the certification just named', evidence: denial }
  }
  if (CERTIFICATION_SCOPE_LIMIT.test(phrase)) {
    return { accepted: true, note: 'the document limits which products it covers', evidence: phrase }
  }
  return { accepted: true }
}

function findAnaphoricDenial(
  mention: CertificationMention,
  scopes: readonly ReadingScope[],
  mentions: readonly CertificationMention[],
): string | undefined {
  const scopesHoldingMentions = new Set(mentions.map((other) => other.scopeIndex))
  for (const neighbourIndex of [mention.scopeIndex - 1, mention.scopeIndex + 1]) {
    const neighbour = scopes[neighbourIndex]
    if (!neighbour) continue
    // A blank line between them ends the adjacency: two paragraphs are not one sentence.
    if (scopes[Math.max(mention.scopeIndex, neighbourIndex)]!.separatedFromPrevious) continue
    // A neighbour that names a certification of its own is talking about that one, not about this.
    if (scopesHoldingMentions.has(neighbourIndex)) continue
    if (!ANAPHORIC_CERTIFICATION_REFERENCE.test(neighbour.text)) continue
    const denies = isNegated(neighbour.text)
      || CERTIFICATION_STATUS_RULES.some((rule) => rule.pattern.test(neighbour.text))
    if (denies) return neighbour.text
  }
  return undefined
}

/**
 * The last obligation: say so where the document talks about certification and nothing could be read
 * out of it. Silence there is the failure this tier exists to avoid — it reads exactly like a page
 * that mentioned no certification at all, and a reader downstream cannot tell the two apart.
 */
function warnAboutCertificationTextItCouldNotRead(
  documentText: string,
  segments: readonly ExtractedSegment[],
  listedSegmentIds: ReadonlySet<string>,
  heldSegmentIds: ReadonlySet<string>,
  spokenSegmentIds: Set<string>,
  warnings: string[],
): void {
  for (const segment of segments) {
    const field = CERTIFICATION_FIELD.exec(segment.text)?.[1]
    const listContent = field ?? (listedSegmentIds.has(segment.segmentId) ? segment.text : undefined)
    if (listContent === undefined) continue
    for (const item of listContent.split(CERTIFICATION_ITEM_BOUNDARY).map((part) => part.trim()).filter(Boolean)) {
      if (readDesignations(item, true).length > 0) continue
      warnings.push(`capabilities.certifications: unrecognized certification item "${item}" was not accepted.`)
      spokenSegmentIds.add(segment.segmentId)
    }
  }
  // A label and the list it opens are one passage, and so are a heading and its rows. Judging the
  // passage rather than the line is what keeps "Certifications:" from announcing that it holds
  // nothing while the lines beneath it were read perfectly well.
  for (const passage of groupIntoPassages(documentText, segments)) {
    if (passage.some((segment) => heldSegmentIds.has(segment.segmentId) || spokenSegmentIds.has(segment.segmentId))) {
      continue
    }
    for (const segment of passage) {
      if (!CERTIFICATION_REFERENCE.test(segment.text)) continue
      warnings.push(
        `capabilities.certifications: this line refers to certification but nothing in it could be read as one held: "${segment.text}"`,
      )
    }
  }
}

/** Consecutive lines with no blank line between them: what a reader would call one passage. */
function groupIntoPassages(
  documentText: string,
  segments: readonly ExtractedSegment[],
): ExtractedSegment[][] {
  const passages: ExtractedSegment[][] = []
  let current: ExtractedSegment[] = []
  let previousEnd: number | undefined
  for (const segment of segments) {
    const separated = previousEnd === undefined
      || /\n\s*\n/.test(documentText.slice(previousEnd, segment.startOffset))
    previousEnd = segment.endOffset
    if (separated && current.length > 0) {
      passages.push(current)
      current = []
    }
    current.push(segment)
  }
  if (current.length > 0) passages.push(current)
  return passages
}

const CERTIFICATION_ITEM_BOUNDARY = /[,、;；|｜\t]|[ ]{2,}/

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
