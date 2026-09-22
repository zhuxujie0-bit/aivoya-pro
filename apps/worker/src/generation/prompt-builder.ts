import { createHash } from 'node:crypto'

import type { StructuredCompletionInput } from '@aivoya/provider-sdk'

import { COLD_OUTREACH_EMAIL_SKILL } from './cold-outreach-playbook.js'

export const GENERATION_PROMPT_TEMPLATE_KEY = 'evidence_bound_text_generation'
export const GENERATION_PROMPT_TEMPLATE_VERSION = '1.0.0'

const DEFAULT_MAX_KNOWLEDGE_CHARACTERS = 32_000
const ABSOLUTE_MAX_KNOWLEDGE_CHARACTERS = 60_000
const MAX_SINGLE_KNOWLEDGE_BODY_CHARACTERS = 8_000
const MAX_KNOWLEDGE_INPUTS = 128
const MAX_PROMPT_CHARACTERS = 80_000
const MAX_BRAND_VOICE_CHARACTERS = 4_000
const MAX_FORBIDDEN_CLAIMS = 50
const MAX_FORBIDDEN_CLAIM_CHARACTERS = 500
const MAX_FORBIDDEN_CLAIMS_CHARACTERS = 10_000
const MAX_REQUIRED_DISCLAIMERS = 20
const MAX_REQUIRED_DISCLAIMER_CHARACTERS = 2_000
const MAX_REQUIRED_DISCLAIMERS_CHARACTERS = 10_000
const MAX_COMPANY_FACTS = 100
const MAX_COMPANY_FACT_KEY_CHARACTERS = 160
const MAX_COMPANY_FACT_CHARACTERS = 1_000
const MAX_COMPANY_FACTS_CHARACTERS = 20_000
const MAX_BRAND_CHARACTERS = 30_000

export type GenerationPurpose =
  | 'VALUE_PROPOSITION'
  | 'EMAIL'
  | 'LINKEDIN'
  | 'WHATSAPP'
  | 'PRODUCT_INTRODUCTION'

export type GenerationChannel = 'EMAIL' | 'LINKEDIN' | 'WHATSAPP' | 'LANDING_PAGE' | 'GENERAL'

export type GenerationRequestContext = Readonly<{
  purpose: GenerationPurpose
  channel: GenerationChannel
  market: string
  language: string
  targetRole: string
  tone: string
}>

export type GenerationKnowledgeInput = Readonly<{
  knowledgeVersionId: string
  ordinal: number
  dimension: string
  title: string
  body: string
}>

export type GenerationBrandProfile = Readonly<{
  voice: unknown
  forbiddenClaims: unknown
  requiredDisclaimers: unknown
  companyFacts: unknown
}>

type JsonFact = string | number | boolean

export type NormalizedGenerationBrandProfile = Readonly<{
  voice: string
  forbiddenClaims: readonly string[]
  requiredDisclaimers: readonly string[]
  companyFacts: readonly JsonFact[] | Readonly<Record<string, JsonFact>>
}>

export type GeneratedTextOutput = Readonly<{
  body: string
  citations: readonly string[]
}>

export type GenerationPromptInput = Readonly<{
  request: GenerationRequestContext
  inputs: readonly GenerationKnowledgeInput[]
  brand: GenerationBrandProfile
  maxKnowledgeCharacters?: number
}>

export type BuiltGenerationPrompt = StructuredCompletionInput<GeneratedTextOutput> & Readonly<{
  templateKey: typeof GENERATION_PROMPT_TEMPLATE_KEY
  templateVersion: typeof GENERATION_PROMPT_TEMPLATE_VERSION
  promptHash: string
  knowledgeVersionIds: readonly string[]
}>

export class GenerationOutputError extends Error {
  readonly code = 'GENERATION_OUTPUT_INVALID'

  constructor() {
    super('GENERATION_OUTPUT_INVALID')
    this.name = 'GenerationOutputError'
  }
}

export class GenerationPromptError extends Error {
  readonly code = 'GENERATION_INPUT_INSUFFICIENT'

  constructor() {
    super('GENERATION_INPUT_INSUFFICIENT')
    this.name = 'GenerationPromptError'
  }
}

export function buildGenerationPrompt(input: GenerationPromptInput): BuiltGenerationPrompt {
  const brand = normalizeGenerationBrandProfile(input.brand)
  validateKnowledgeInputs(input.inputs)
  const orderedInputs = orderKnowledgeInputs(input.inputs)
  if (orderedInputs.length === 0 || orderedInputs.length > MAX_KNOWLEDGE_INPUTS) {
    throw new GenerationPromptError()
  }

  const knowledgeVersionIds = orderedInputs.map(({ knowledgeVersionId }) => knowledgeVersionId)
  if (new Set(knowledgeVersionIds).size !== knowledgeVersionIds.length
    || knowledgeVersionIds.some((id) => id.trim().length === 0)) {
    throw new GenerationPromptError()
  }

  const knowledgeBudget = normalizeKnowledgeBudget(input.maxKnowledgeCharacters)
  if (knowledgeBudget < orderedInputs.length) throw new GenerationPromptError()
  let remainingKnowledgeCharacters = knowledgeBudget
  const knowledge = orderedInputs.map((entry, index) => {
    const normalizedBody = normalizeMultiline(entry.body)
    const remainingInputs = orderedInputs.length - index
    const fairShare = Math.floor(remainingKnowledgeCharacters / remainingInputs)
    const bodyLimit = Math.min(MAX_SINGLE_KNOWLEDGE_BODY_CHARACTERS, fairShare)
    const body = sliceCharacters(normalizedBody, bodyLimit)
    remainingKnowledgeCharacters -= characterCount(body)
    return {
      id: entry.knowledgeVersionId,
      dimension: sliceCharacters(entry.dimension.trim(), 64),
      title: sliceCharacters(normalizeInline(entry.title), 240),
      body,
    }
  })

  const maxBodyCharacters = generationBodyLimit(input.request.purpose, input.request.channel)
  const jsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['body', 'citations'],
    properties: {
      body: { type: 'string', minLength: 1, maxLength: maxBodyCharacters },
      citations: {
        type: 'array',
        minItems: 1,
        uniqueItems: true,
        items: { type: 'string', enum: knowledgeVersionIds },
      },
    },
  } as const
  const messages = [
    {
      role: 'system' as const,
      content: (() => {
        const base = [
          'Create text using only the supplied evidence-bound knowledge.',
          'Return strict JSON with exactly body and citations.',
          'Citations must be supplied opaque knowledge-version IDs, and every factual or numeric claim must be supported by cited knowledge.',
          'Do not invent facts, measurements, certifications, guarantees, contacts, or URLs.',
        ].join(' ')
        // Cold-outreach writing skill applies only to email drafting; other purposes keep the
        // generic instruction (and their unchanged promptHash) untouched.
        return input.request.purpose === 'EMAIL' ? `${base}\n\n${COLD_OUTREACH_EMAIL_SKILL}` : base
      })(),
    },
    {
      role: 'user' as const,
      content: JSON.stringify({
        request: input.request,
        constraints: {
          language: input.request.language,
          channel: input.request.channel,
          purpose: input.request.purpose,
          maximumBodyCharacters: maxBodyCharacters,
          brandVoice: brand.voice,
          forbiddenClaims: brand.forbiddenClaims,
          requiredDisclaimers: brand.requiredDisclaimers,
          companyFacts: brand.companyFacts,
        },
        knowledge,
      }),
    },
  ] as const
  if (messages.reduce((total, message) => total + characterCount(message.content), 0) > MAX_PROMPT_CHARACTERS) {
    throw new GenerationPromptError()
  }
  const promptHash = hashCanonical({
    templateKey: GENERATION_PROMPT_TEMPLATE_KEY,
    templateVersion: GENERATION_PROMPT_TEMPLATE_VERSION,
    jsonSchema,
    messages,
  })

  return {
    schemaName: 'evidence_bound_generated_text_v1',
    jsonSchema,
    messages,
    parse: parseGeneratedTextOutput,
    templateKey: GENERATION_PROMPT_TEMPLATE_KEY,
    templateVersion: GENERATION_PROMPT_TEMPLATE_VERSION,
    promptHash,
    knowledgeVersionIds,
  }
}

export function parseGeneratedTextOutput(value: unknown): GeneratedTextOutput {
  const normalizedCitations = isRecord(value) && Array.isArray(value.citations)
    ? value.citations.map((citation) => typeof citation === 'string' ? citation.trim() : citation)
    : []
  if (!isRecord(value)
    || Object.keys(value).length !== 2
    || typeof value.body !== 'string'
    || !Array.isArray(value.citations)
    || value.citations.length === 0
    || value.citations.some((citation) => typeof citation !== 'string' || citation.trim().length === 0)
    || new Set(normalizedCitations).size !== normalizedCitations.length) {
    throw new GenerationOutputError()
  }
  return {
    body: normalizeMultiline(value.body),
    citations: normalizedCitations as string[],
  }
}

export function generationBodyLimit(purpose: GenerationPurpose, channel: GenerationChannel): number {
  const purposeLimits: Readonly<Record<GenerationPurpose, number>> = {
    VALUE_PROPOSITION: 600,
    EMAIL: 12_000,
    LINKEDIN: 3_000,
    WHATSAPP: 1_000,
    PRODUCT_INTRODUCTION: 10_000,
  }
  const channelLimits: Readonly<Record<GenerationChannel, number>> = {
    EMAIL: 12_000,
    LINKEDIN: 3_000,
    WHATSAPP: 1_000,
    LANDING_PAGE: 20_000,
    GENERAL: 10_000,
  }
  return Math.min(purposeLimits[purpose], channelLimits[channel])
}

export function normalizeGenerationBrandProfile(value: GenerationBrandProfile): NormalizedGenerationBrandProfile {
  if (!isRecord(value) || typeof value.voice !== 'string') throw new GenerationPromptError()
  const voice = normalizeBrandText(value.voice)
  if (voice.length === 0 || characterCount(voice) > MAX_BRAND_VOICE_CHARACTERS) {
    throw new GenerationPromptError()
  }
  const forbiddenClaims = normalizeBoundedStringArray(
    value.forbiddenClaims,
    MAX_FORBIDDEN_CLAIMS,
    MAX_FORBIDDEN_CLAIM_CHARACTERS,
    MAX_FORBIDDEN_CLAIMS_CHARACTERS,
  )
  const requiredDisclaimers = normalizeBoundedStringArray(
    value.requiredDisclaimers,
    MAX_REQUIRED_DISCLAIMERS,
    MAX_REQUIRED_DISCLAIMER_CHARACTERS,
    MAX_REQUIRED_DISCLAIMERS_CHARACTERS,
  )
  const companyFacts = normalizeCompanyFacts(value.companyFacts)
  const totalCharacters = characterCount(voice)
    + forbiddenClaims.reduce((total, claim) => total + characterCount(claim), 0)
    + requiredDisclaimers.reduce((total, disclaimer) => total + characterCount(disclaimer), 0)
    + companyFactCharacters(companyFacts)
  if (totalCharacters > MAX_BRAND_CHARACTERS) throw new GenerationPromptError()
  return { voice, forbiddenClaims, requiredDisclaimers, companyFacts }
}

export function hashCanonical(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

function orderKnowledgeInputs(inputs: readonly GenerationKnowledgeInput[]): GenerationKnowledgeInput[] {
  return [...inputs].sort((left, right) => left.ordinal - right.ordinal
    || compareStrings(left.knowledgeVersionId, right.knowledgeVersionId))
}

function validateKnowledgeInputs(inputs: readonly GenerationKnowledgeInput[]): void {
  if (inputs.some((entry) => !Number.isSafeInteger(entry.ordinal)
    || entry.ordinal < 0
    || entry.knowledgeVersionId.trim().length === 0
    || entry.dimension.trim().length === 0
    || entry.title.trim().length === 0
    || entry.body.trim().length === 0)) {
    throw new GenerationPromptError()
  }
  if (new Set(inputs.map(({ ordinal }) => ordinal)).size !== inputs.length) {
    throw new GenerationPromptError()
  }
}

function normalizeKnowledgeBudget(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_KNOWLEDGE_CHARACTERS
  if (!Number.isSafeInteger(value) || value < 1) throw new GenerationPromptError()
  return Math.min(value, ABSOLUTE_MAX_KNOWLEDGE_CHARACTERS)
}

function normalizeBoundedStringArray(
  value: unknown,
  maximumItems: number,
  maximumItemCharacters: number,
  maximumTotalCharacters: number,
): string[] {
  if (!Array.isArray(value) || value.length > maximumItems) throw new GenerationPromptError()
  const normalized: string[] = []
  let totalCharacters = 0
  for (const item of value) {
    if (typeof item !== 'string') throw new GenerationPromptError()
    const text = normalizeBrandText(item)
    const length = characterCount(text)
    if (length === 0 || length > maximumItemCharacters) throw new GenerationPromptError()
    totalCharacters += length
    if (totalCharacters > maximumTotalCharacters) throw new GenerationPromptError()
    if (!normalized.includes(text)) normalized.push(text)
  }
  return normalized
}

function normalizeCompanyFacts(value: unknown): readonly JsonFact[] | Readonly<Record<string, JsonFact>> {
  if (isJsonFact(value)) return [normalizeJsonFact(value)]
  if (Array.isArray(value)) {
    if (value.length > MAX_COMPANY_FACTS) throw new GenerationPromptError()
    const facts = value.map(normalizeJsonFact)
    if (companyFactCharacters(facts) > MAX_COMPANY_FACTS_CHARACTERS) throw new GenerationPromptError()
    return facts
  }
  if (!isRecord(value) || Object.keys(value).length > MAX_COMPANY_FACTS) throw new GenerationPromptError()
  const entries = Object.entries(value).sort(([left], [right]) => compareStrings(left, right)).map(([key, fact]) => {
    const normalizedKey = normalizeInline(normalizeBrandText(key))
    if (normalizedKey.length === 0 || characterCount(normalizedKey) > MAX_COMPANY_FACT_KEY_CHARACTERS) {
      throw new GenerationPromptError()
    }
    return [normalizedKey, normalizeJsonFact(fact)] as const
  })
  const facts = Object.fromEntries(entries)
  if (companyFactCharacters(facts) > MAX_COMPANY_FACTS_CHARACTERS) throw new GenerationPromptError()
  return facts
}

function normalizeJsonFact(value: unknown): JsonFact {
  if (typeof value === 'string') {
    const normalized = normalizeBrandText(value)
    if (normalized.length === 0 || characterCount(normalized) > MAX_COMPANY_FACT_CHARACTERS) {
      throw new GenerationPromptError()
    }
    return normalized
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || characterCount(String(value)) > MAX_COMPANY_FACT_CHARACTERS) {
      throw new GenerationPromptError()
    }
    return value
  }
  if (typeof value === 'boolean') return value
  throw new GenerationPromptError()
}

function companyFactCharacters(value: readonly JsonFact[] | Readonly<Record<string, JsonFact>>): number {
  if (Array.isArray(value)) return value.reduce((total, fact) => total + characterCount(String(fact)), 0)
  return Object.entries(value).reduce((total, [key, fact]) => total
    + characterCount(key) + characterCount(String(fact)), 0)
}

function normalizeBrandText(value: string): string {
  const normalized = value.normalize('NFKC').replace(/\p{Cf}/gu, '')
  if (Array.from(normalized).some((character) => {
    const codePoint = character.codePointAt(0)!
    return (codePoint < 32 && codePoint !== 9 && codePoint !== 10 && codePoint !== 13)
      || (codePoint >= 127 && codePoint <= 159)
  })) {
    throw new GenerationPromptError()
  }
  return normalizeMultiline(normalized)
}

function isJsonFact(value: unknown): value is JsonFact {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

function normalizeInline(value: string): string {
  return value.trim().replace(/\s+/gu, ' ')
}

function normalizeMultiline(value: string): string {
  return value.replace(/\r\n?/gu, '\n').trim()
}

function sliceCharacters(value: string, maximum: number): string {
  return Array.from(value).slice(0, maximum).join('')
}

function characterCount(value: string): number {
  return Array.from(value).length
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.keys(value).sort()
    .map((key) => [key, canonicalValue(value[key])]))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}
