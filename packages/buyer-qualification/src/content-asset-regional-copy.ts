import { createHash } from 'node:crypto'

import {
  contentAssetRegionalCopyInputSchema,
  contentAssetRegionalCopyModelResponseSchema,
  contentAssetRegionalCopySchema,
  type ContentAssetProductProfile,
  type ContentAssetTextProductProfile,
  type ContentAssetRegionalCopy,
  type ContentAssetRegionalCopyEvidenceRef,
  type ContentAssetRegionalCopyImmutableFact,
  type ContentAssetRegionalCopyInput,
  type ContentAssetRegionalCopyLocale,
  type ContentAssetRegionalCopyModelResponse,
} from '@aivoya/contracts'

export const REGIONAL_COPY_SEMANTIC_PRECEDENCE = [
  'FACT_AND_COMPLIANCE',
  'LOCALE',
  'COMPANY_VOICE',
  'PRODUCT_FAMILY',
  'GENERIC',
] as const

export interface RegionalCopyModelRequest {
  readonly locale: ContentAssetRegionalCopyLocale
  readonly inputMode: 'VISUAL_REFERENCE' | 'TEXT_GROUNDED'
  readonly profileReviewStatus: 'PENDING_REVIEW' | 'APPROVED'
  readonly productProfile: ContentAssetProductProfile | ContentAssetTextProductProfile
  readonly evidenceRefs: readonly ContentAssetRegionalCopyEvidenceRef[]
  readonly immutableFacts: readonly ContentAssetRegionalCopyImmutableFact[]
  readonly regionProfileVersion: string
  readonly companyVoiceVersion?: string
  readonly promptProfileVersion: string
  readonly modelProfileVersion: string
  readonly semanticPrecedence: typeof REGIONAL_COPY_SEMANTIC_PRECEDENCE
}

export interface RegionalCopyModelPort {
  generate(request: RegionalCopyModelRequest): Promise<unknown>
}

export type CompileContentAssetRegionalCopyResult =
  | { readonly status: 'SUCCEEDED'; readonly copy: ContentAssetRegionalCopy }
  | {
    readonly status: 'FAILED'
    readonly errorCode:
      | 'CONTENT_ASSET_REGIONAL_COPY_INPUT_INVALID'
      | 'CONTENT_ASSET_REGIONAL_COPY_MODEL_FAILED'
      | 'CONTENT_ASSET_REGIONAL_COPY_OUTPUT_INVALID'
  }

export async function compileContentAssetRegionalCopy(
  rawInput: ContentAssetRegionalCopyInput,
  modelPort: RegionalCopyModelPort,
): Promise<CompileContentAssetRegionalCopyResult> {
  const inputResult = contentAssetRegionalCopyInputSchema.safeParse(rawInput)
  if (!inputResult.success) {
    return { status: 'FAILED', errorCode: 'CONTENT_ASSET_REGIONAL_COPY_INPUT_INVALID' }
  }
  const input = canonicalInput(inputResult.data)

  let rawResponse: unknown
  try {
    rawResponse = await modelPort.generate(toModelRequest(input))
  } catch {
    return { status: 'FAILED', errorCode: 'CONTENT_ASSET_REGIONAL_COPY_MODEL_FAILED' }
  }

  try {
    return {
      status: 'SUCCEEDED',
      copy: validateContentAssetRegionalCopy(input, rawResponse),
    }
  } catch {
    return { status: 'FAILED', errorCode: 'CONTENT_ASSET_REGIONAL_COPY_OUTPUT_INVALID' }
  }
}

export function validateContentAssetRegionalCopy(
  rawInput: ContentAssetRegionalCopyInput,
  rawResponse: unknown,
): ContentAssetRegionalCopy {
  const input = canonicalInput(contentAssetRegionalCopyInputSchema.parse(rawInput))
  const response = contentAssetRegionalCopyModelResponseSchema.parse(rawResponse)
  validateEvidenceClosure(input, response)
  validateImmutableFacts(input, response)

  const inputFingerprint = hashCanonical(input)
  const semanticContent = {
    locale: input.locale,
    inputMode: input.inputMode ?? 'VISUAL_REFERENCE',
    profileReviewStatus: input.profileReviewStatus,
    sourceProfileFingerprint: input.sourceProfileFingerprint,
    regionProfileVersion: input.regionProfileVersion,
    ...(input.companyVoiceVersion ? { companyVoiceVersion: input.companyVoiceVersion } : {}),
    promptProfileVersion: input.promptProfileVersion,
    modelProfileVersion: input.modelProfileVersion,
    immutableFacts: input.immutableFacts,
    ...canonicalResponse(response),
  }

  return contentAssetRegionalCopySchema.parse({
    schemaVersion: 'content-asset-regional-copy/1',
    inputFingerprint,
    semanticOutputFingerprint: hashCanonical(semanticContent),
    ...semanticContent,
  })
}

function toModelRequest(input: ContentAssetRegionalCopyInput): RegionalCopyModelRequest {
  const publicEvidence = input.evidenceRefs.filter(({ category, publicUse }) =>
    category !== 'SENSITIVE' && publicUse === 'ALLOW')
  const productProfile: ContentAssetProductProfile | ContentAssetTextProductProfile = {
    ...input.productProfile,
    sensitiveFindings: [],
  }
  return {
    locale: input.locale,
    inputMode: input.inputMode ?? 'VISUAL_REFERENCE',
    profileReviewStatus: input.profileReviewStatus,
    productProfile,
    evidenceRefs: publicEvidence,
    immutableFacts: input.immutableFacts,
    regionProfileVersion: input.regionProfileVersion,
    ...(input.companyVoiceVersion ? { companyVoiceVersion: input.companyVoiceVersion } : {}),
    promptProfileVersion: input.promptProfileVersion,
    modelProfileVersion: input.modelProfileVersion,
    semanticPrecedence: REGIONAL_COPY_SEMANTIC_PRECEDENCE,
  }
}

function validateEvidenceClosure(
  input: ContentAssetRegionalCopyInput,
  response: ContentAssetRegionalCopyModelResponse,
): void {
  const publicEvidence = new Set(input.evidenceRefs
    .filter(({ category, publicUse }) => category !== 'SENSITIVE' && publicUse === 'ALLOW')
    .map(({ evidenceBlockId }) => evidenceBlockId))
  const observedEvidence = new Set(profileFacts(input.productProfile)
    .flatMap((fact) => fact.state === 'OBSERVED' ? fact.evidenceBlockIds : []))

  for (const block of responseBlocks(response)) {
    if (block.evidenceBlockIds.some((id) => !publicEvidence.has(id))) {
      throw new Error('CONTENT_ASSET_REGIONAL_COPY_EVIDENCE_INVALID')
    }
    if (block.claimStrength === 'HARD'
      && block.evidenceBlockIds.some((id) => !observedEvidence.has(id))) {
      throw new Error('CONTENT_ASSET_REGIONAL_COPY_EVIDENCE_INVALID')
    }
  }
}

function validateImmutableFacts(
  input: ContentAssetRegionalCopyInput,
  response: ContentAssetRegionalCopyModelResponse,
): void {
  for (const block of responseBlocks(response)) {
    if (block.claimStrength !== 'HARD') continue
    for (const token of numericTokens(block.text)) {
      const supported = input.immutableFacts.some((fact) =>
        fact.value.toLocaleLowerCase('en-US').includes(token.toLocaleLowerCase('en-US'))
        && fact.evidenceBlockIds.some((id) => block.evidenceBlockIds.includes(id)))
      if (!supported) {
        throw new Error('CONTENT_ASSET_REGIONAL_COPY_IMMUTABLE_FACT_INVALID')
      }
    }
  }
}

function responseBlocks(response: ContentAssetRegionalCopyModelResponse) {
  return [
    response.title,
    response.summary,
    ...response.visibleFeatures,
    ...(response.groundedFacts ?? []),
    response.disclaimer,
    response.cta,
  ]
}

function numericTokens(text: string): string[] {
  return text.match(/\d+(?:[.,]\d+)?(?:\s*(?:mAh|kW|Wh|Ah|mm|cm|kg|inches|inch|W|V|A|g))?/giu) ?? []
}

function canonicalInput(input: ContentAssetRegionalCopyInput): ContentAssetRegionalCopyInput {
  return {
    ...input,
    evidenceRefs: [...input.evidenceRefs].sort((left, right) =>
      compare(left.evidenceBlockId, right.evidenceBlockId)),
    immutableFacts: [...input.immutableFacts].map((fact) => ({
      ...fact,
      evidenceBlockIds: [...fact.evidenceBlockIds].sort(compare),
    })).sort((left, right) => compare(left.factId, right.factId)),
  }
}

function canonicalResponse(response: ContentAssetRegionalCopyModelResponse): ContentAssetRegionalCopyModelResponse {
  const block = <T extends { evidenceBlockIds: string[] }>(value: T): T => ({
    ...value,
    evidenceBlockIds: [...value.evidenceBlockIds].sort(compare),
  })
  return {
    title: block(response.title),
    summary: block(response.summary),
    visibleFeatures: response.visibleFeatures.map(block).sort((left, right) => compare(left.text, right.text)),
    ...(response.groundedFacts
      ? { groundedFacts: response.groundedFacts.map(block).sort((left, right) => compare(left.text, right.text)) }
      : {}),
    disclaimer: block(response.disclaimer),
    cta: block(response.cta),
  }
}

function profileFacts(profile: ContentAssetProductProfile | ContentAssetTextProductProfile) {
  return [
    profile.productName,
    profile.category,
    ...(profile.schemaVersion === 'content-asset-text-product-profile/1'
      ? profile.groundedFacts
      : profile.visibleFeatures),
  ]
}

function hashCanonical(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalValue(value))).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
