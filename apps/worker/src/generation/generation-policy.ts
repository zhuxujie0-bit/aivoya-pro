import {
  generationBodyLimit,
  hashCanonical,
  normalizeGenerationBrandProfile,
  type GeneratedTextOutput,
  type GenerationBrandProfile,
  type GenerationKnowledgeInput,
  type GenerationPurpose,
  type GenerationRequestContext,
} from './prompt-builder.js'

export type GenerationPolicyReason =
  | 'OUTPUT_EMPTY'
  | 'CITATIONS_MISSING'
  | 'CITATION_UNKNOWN'
  | 'NUMERIC_CLAIM_UNSUPPORTED'
  | 'BRAND_CLAIM_FORBIDDEN'
  | 'DISCLAIMER_MISSING'
  | 'OUTPUT_TOO_LONG'
  | 'LOCALE_MISMATCH'

export class GenerationPolicyError extends Error {
  readonly code = 'GENERATION_POLICY_REJECTED'

  constructor(readonly reason: GenerationPolicyReason) {
    super('GENERATION_POLICY_REJECTED')
    this.name = 'GenerationPolicyError'
  }
}

export function validateGeneratedText(
  output: GeneratedTextOutput,
  inputs: readonly GenerationKnowledgeInput[],
  brand: GenerationBrandProfile,
  policy: GenerationRequestContext | GenerationPurpose,
): GeneratedTextOutput {
  const normalizedBrand = normalizeGenerationBrandProfile(brand)
  const body = normalizeBody(output.body)
  if (body.length === 0) reject('OUTPUT_EMPTY')

  const citations = normalizeCitations(output.citations, inputs)
  if (citations.length === 0) reject('CITATIONS_MISSING')

  const inputsById = new Map(inputs.map((input) => [input.knowledgeVersionId, input]))
  if (citations.some((citation) => !inputsById.has(citation))) reject('CITATION_UNKNOWN')

  const context = typeof policy === 'string' ? purposeOnlyContext(policy) : policy
  if (characterCount(body) > generationBodyLimit(context.purpose, context.channel)) reject('OUTPUT_TOO_LONG')
  if (context.language.length > 0 && hasLocaleMismatch(body, context.language)) reject('LOCALE_MISMATCH')

  const normalizedBody = searchableText(body)
  const bodyClaimTokens = claimTokens(body)
  if (normalizedBrand.forbiddenClaims.some((claim) => containsTokenSequence(bodyClaimTokens, claimTokens(claim)))) {
    reject('BRAND_CLAIM_FORBIDDEN')
  }

  if (normalizedBrand.requiredDisclaimers.some((disclaimer) => {
    const normalizedDisclaimer = searchableText(disclaimer)
    return normalizedDisclaimer.length > 0 && !normalizedBody.includes(normalizedDisclaimer)
  })) reject('DISCLAIMER_MISSING')

  const citedNumbers = new Set(citations.flatMap((citation) => {
    const source = inputsById.get(citation)
    return source === undefined ? [] : numericTokens(source.body)
  }))
  if (numericTokens(removeAllowedNumericContexts(body)).some((token) => !citedNumbers.has(token))) {
    reject('NUMERIC_CLAIM_UNSUPPORTED')
  }

  return { body, citations }
}

export function hashGeneratedText(output: GeneratedTextOutput): string {
  return hashCanonical({
    body: normalizeBody(output.body),
    citations: [...new Set(output.citations.map((citation) => citation.trim()))].sort(),
  })
}

function normalizeCitations(
  citations: readonly string[],
  inputs: readonly GenerationKnowledgeInput[],
): string[] {
  const inputOrder = new Map([...inputs]
    .sort((left, right) => left.ordinal - right.ordinal
      || compareStrings(left.knowledgeVersionId, right.knowledgeVersionId))
    .map((input, index) => [input.knowledgeVersionId, index]))
  return [...new Set(citations.map((citation) => citation.trim()).filter(Boolean))]
    .sort((left, right) => (inputOrder.get(left) ?? Number.MAX_SAFE_INTEGER)
      - (inputOrder.get(right) ?? Number.MAX_SAFE_INTEGER)
      || left.localeCompare(right, 'en'))
}

function purposeOnlyContext(purpose: GenerationPurpose): GenerationRequestContext {
  const inferredChannel = purpose === 'LINKEDIN' || purpose === 'WHATSAPP' || purpose === 'EMAIL'
    ? purpose
    : 'GENERAL'
  return {
    purpose,
    channel: inferredChannel,
    language: '',
    market: '',
    targetRole: '',
    tone: '',
  }
}

function hasLocaleMismatch(body: string, language: string): boolean {
  const locale = language.trim().toLowerCase().split(/[-_]/u)[0]
  const hasHan = /\p{Script=Han}/u.test(body)
  const hasJapanese = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(body)
  const hasKorean = /\p{Script=Hangul}/u.test(body)
  const hasCyrillic = /\p{Script=Cyrillic}/u.test(body)
  if (locale === 'zh') return !hasHan || hasJapanese || hasKorean || hasCyrillic
  if (locale === 'ja') return !hasJapanese || hasKorean || hasCyrillic
  if (locale === 'ko') return !hasKorean || hasJapanese || hasCyrillic
  if (locale === 'ru') return !hasCyrillic || hasHan || hasJapanese || hasKorean
  if (!locale || !LATIN_LANGUAGE_MARKERS.has(locale)
    || hasHan || hasJapanese || hasKorean || hasCyrillic) return true

  const tokens = claimTokens(body)
  const scores = [...LATIN_LANGUAGE_MARKERS].map(([candidate, markers]) => ({
    locale: candidate,
    score: tokens.reduce((total, token) => total + (markers.has(token) ? 1 : 0), 0),
  })).sort((left, right) => right.score - left.score || compareStrings(left.locale, right.locale))
  const winner = scores[0]
  const runnerUp = scores[1]
  return winner === undefined
    || winner.score < 2
    || winner.score === runnerUp?.score
    || winner.locale !== locale
}

function removeAllowedNumericContexts(body: string): string {
  return body.normalize('NFKC')
    .replace(/\d{4}年\d{1,2}月\d{1,2}日/gu, ' ')
    .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/gu, ' ')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/gu, ' ')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S+/giu, ' ')
    .replace(
      /(?:phone|tel(?:ephone)?|fax|whatsapp|wechat|mobile|电话|手机|传真|微信)\s*[:：]?\s*(?:\+?\d)(?:[\t ().-]*\d){6,14}(?=\s*(?:[,;。；]|[.!?]\s+\p{L}|$))/giu,
      ' ',
    )
}

function numericTokens(value: string): string[] {
  const normalized = value.normalize('NFKC')
  const matcher = /[+−±-]?(?:(?:\d{1,3}(?:[ ,.\u202f]\d{3})+(?:[.,]\d+)?)|\d+(?:[.,]\d+)?)/gu
  const tokens: string[] = []
  for (const match of normalized.matchAll(matcher)) {
    const number = match[0]
    if (number === undefined || match.index === undefined) continue
    const before = normalized.slice(0, match.index)
    const after = normalized.slice(match.index + number.length)
    const currency = before.match(/([$€£¥])\s*$/u)?.[1]
    const adjacentUnit = after.match(ADJACENT_UNIT_PATTERN)?.[1]
    tokens.push(`${canonicalNumber(number)}|${canonicalUnit(currency ?? adjacentUnit ?? '')}`)
  }
  return tokens
}

function normalizeBody(body: string): string {
  return body.replace(/\r\n?/gu, '\n').trim()
}

function searchableText(value: string): string {
  return value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim()
    .replace(/\s+/gu, ' ').toLocaleLowerCase('en-US')
}

function characterCount(value: string): number {
  return Array.from(value).length
}

function reject(reason: GenerationPolicyReason): never {
  throw new GenerationPolicyError(reason)
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function claimTokens(value: string): string[] {
  return searchableText(value).match(/[\p{L}\p{N}]+/gu) ?? []
}

function containsTokenSequence(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  return haystack.some((_token, start) => needle.every((token, offset) => haystack[start + offset] === token))
}

function canonicalNumber(value: string): string {
  const signNormalized = value.replace(/^−/u, '-').replace(/^\+/u, '')
  const sign = signNormalized.startsWith('-') || signNormalized.startsWith('±') ? signNormalized[0]! : ''
  const unsigned = (sign.length > 0 ? signNormalized.slice(1) : signNormalized).replace(/[ \u202f]/gu, '')
  const lastDot = unsigned.lastIndexOf('.')
  const lastComma = unsigned.lastIndexOf(',')
  let integerPart = unsigned
  let fractionalPart: string | undefined
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalIndex = Math.max(lastDot, lastComma)
    integerPart = unsigned.slice(0, decimalIndex).replace(/[.,]/gu, '')
    fractionalPart = unsigned.slice(decimalIndex + 1)
  } else {
    const separator = lastDot >= 0 ? '.' : lastComma >= 0 ? ',' : undefined
    if (separator !== undefined) {
      const parts = unsigned.split(separator)
      const grouped = parts.length > 1
        && parts[0]!.length <= 3
        && Number(parts[0]) !== 0
        && parts.slice(1).every((part) => part.length === 3)
      if (grouped) integerPart = parts.join('')
      else {
        integerPart = parts.slice(0, -1).join('')
        fractionalPart = parts.at(-1)
      }
    }
  }
  const integer = integerPart.replace(/^0+(?=\d)/u, '')
  if (fractionalPart === undefined) return `${sign}${integer}`
  const fraction = fractionalPart.replace(/0+$/u, '')
  return fraction.length === 0 ? `${sign}${integer}` : `${sign}${integer}.${fraction}`
}

function canonicalUnit(value: string): string {
  const normalized = value.normalize('NFKC').toLocaleLowerCase('en-US')
  const aliases: Readonly<Record<string, string>> = {
    percent: '%', percentage: '%',
    millimeter: 'mm', millimeters: 'mm', centimetre: 'cm', centimetres: 'cm', centimeter: 'cm', centimeters: 'cm',
    metre: 'm', metres: 'm', meter: 'm', meters: 'm', kilometre: 'km', kilometres: 'km', kilometer: 'km', kilometers: 'km',
    gram: 'g', grams: 'g', kilogram: 'kg', kilograms: 'kg',
    second: 's', seconds: 's', sec: 's', minute: 'min', minutes: 'min', hour: 'h', hours: 'h',
    day: 'day', days: 'day', week: 'week', weeks: 'week', month: 'month', months: 'month', year: 'year', years: 'year',
  }
  return aliases[normalized] ?? normalized
}

const ADJACENT_UNIT_PATTERN = /^\s*(%|percent(?:age)?|millimeters?|centi(?:meters?|metres?)|kilo(?:meters?|metres?)|meters?|metres?|mm|cm|km|µm|um|nm|kilograms?|grams?|kg|mg|g|lb|lbs|oz|liters?|litres?|ml|l|°c|°f|kv|kw|mw|ma|khz|mhz|ghz|mpa|kpa|hz|pa|bar|psi|rpm|ms|seconds?|sec|minutes?|hours?|days?|weeks?|months?|years?|min|hr|pcs?|units?|[svwahf])(?=$|[^\p{L}])/iu

const LATIN_LANGUAGE_MARKERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['en', new Set(['the', 'and', 'with', 'for', 'from', 'your', 'our', 'this', 'we', 'is', 'are', 'verified', 'tolerance', 'results', 'depend', 'application', 'updated', 'less', 'rework', 'product', 'copy', 'promise'])],
  ['de', new Set(['der', 'die', 'das', 'und', 'mit', 'für', 'von', 'ist', 'sind', 'dieses', 'produkt', 'anwendung', 'geprüft', 'ergebnisse', 'abhängig'])],
  ['fr', new Set(['le', 'la', 'les', 'des', 'et', 'avec', 'pour', 'de', 'est', 'sont', 'ce', 'cette', 'produit', 'vérifié', 'résultats', 'dépendent', 'application'])],
  ['es', new Set(['el', 'la', 'los', 'las', 'y', 'con', 'para', 'de', 'es', 'son', 'este', 'esta', 'producto', 'está', 'verificado', 'resultados', 'dependen', 'aplicación'])],
  ['it', new Set(['il', 'lo', 'la', 'gli', 'le', 'e', 'con', 'per', 'di', 'è', 'sono', 'questo', 'questa', 'prodotto', 'verificato', 'risultati', 'dipendono', 'applicazione'])],
  ['pt', new Set(['o', 'a', 'os', 'as', 'e', 'com', 'para', 'de', 'é', 'são', 'este', 'esta', 'produto', 'verificado', 'resultados', 'dependem', 'aplicação'])],
  ['nl', new Set(['de', 'het', 'een', 'en', 'met', 'voor', 'van', 'is', 'zijn', 'dit', 'deze', 'product', 'geverifieerd', 'resultaten', 'afhankelijk', 'toepassing'])],
])
