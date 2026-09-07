import {
  LlmProviderError,
  type LlmContentPart,
  type LlmProvider,
  type ProviderExecutionContext,
} from '@aivoya/provider-sdk'
import sharp from 'sharp'

import {
  DocumentExtractionError,
  type ExtractedSegment,
  type ExtractedVisual,
} from '../extractors/extractor.types.js'

const MAX_VISUALS = 5
const MIN_NORMALIZED_DIMENSION = 256
const MIN_JPEG_QUALITY = 40
const MAX_DECODED_PIXELS = 100_000_000
const MIN_VISION_MESSAGE_CHARACTERS = MAX_VISUALS * 4_096 + 4_096

export interface ImageEvidenceProvider {
  readonly llm: LlmProvider
  readonly identity: Readonly<{
    providerKey: string
    model: string
    profileVersion: string
    adapterVersion: string
  }>
  readonly budget: Readonly<{
    maxTransportBytes: number
    maxDimension: number
    jpegQuality: number
  }>
}

export interface ImageEvidenceResult {
  readonly segments: readonly ExtractedSegment[]
  readonly provenance: ImageEvidenceProvider['identity']
}

const visualSchema = {
  type: 'object', additionalProperties: false, required: ['observations'],
  properties: {
    observations: {
      type: 'array', minItems: 1, maxItems: 50,
      items: {
        type: 'object', additionalProperties: false, required: ['visualIndex', 'text'],
        properties: {
          visualIndex: { type: 'integer', minimum: 0, maximum: MAX_VISUALS - 1 },
          text: { type: 'string', minLength: 1, maxLength: 2_000 },
        },
      },
    },
  },
} as const

type VisualExtraction = Readonly<{
  observations: readonly Readonly<{ visualIndex: number; text: string }>[]
}>

export async function extractImageEvidence(
  provider: ImageEvidenceProvider,
  visuals: readonly ExtractedVisual[],
  context: ProviderExecutionContext,
): Promise<ImageEvidenceResult> {
  validateProvider(provider)
  const selected = visuals.filter((visual) => visual.bytes.byteLength > 0).slice(0, MAX_VISUALS)
  if (selected.length === 0) return { segments: [], provenance: provider.identity }
  const perImageBudget = Math.floor(provider.budget.maxTransportBytes / selected.length)
  if (perImageBudget < 1_024) throw new LlmProviderError('LLM_INPUT_TOO_LARGE', false)
  const normalized = await Promise.all(selected.map(async (visual) => ({
    visual,
    bytes: await normalizeForVision(visual.bytes, perImageBudget, provider.budget),
  })))

  const content: LlmContentPart[] = [
    {
      type: 'text',
      text: 'Inspect the supplied product images. Extract only visible text and observable product properties. Do not infer hidden specifications. Return one observation per grounded visual detail and cite its visualIndex.',
    },
    ...normalized.map(({ bytes }) => ({
      type: 'image_url' as const,
      imageUrl: { url: toDataUrl(bytes), detail: 'low' as const },
    })),
  ]
  const completion = await provider.llm.completeStructured<VisualExtraction>({
    schemaName: 'image_visual_evidence_v1',
    jsonSchema: visualSchema,
    messages: [
      { role: 'system', content: 'You are a strict visual evidence extractor. Never claim text or product properties that are not visible.' },
      { role: 'user', content },
    ],
    parse: parseVisualExtraction,
  }, context)

  const segments = completion.value.observations.map((observation, index) => {
    const visual = selected[observation.visualIndex]
    if (!visual) throw new Error('invalid visual extraction')
    return {
      id: `visual-segment-${String(index + 1).padStart(6, '0')}`,
      text: `Image visual evidence: ${observation.text}`,
      locator: visual.locator,
    }
  })
  return { segments, provenance: provider.identity }
}

function parseVisualExtraction(value: unknown): VisualExtraction {
  if (!isRecord(value) || !Array.isArray(value.observations)
    || value.observations.length < 1 || value.observations.length > 50) {
    throw new Error('invalid visual extraction')
  }
  return {
    observations: value.observations.map((candidate) => {
      if (!isRecord(candidate)
        || typeof candidate.visualIndex !== 'number' || !Number.isInteger(candidate.visualIndex)
        || candidate.visualIndex < 0 || candidate.visualIndex >= MAX_VISUALS
        || typeof candidate.text !== 'string' || candidate.text.trim().length < 1
        || candidate.text.length > 2_000) {
        throw new Error('invalid visual extraction')
      }
      return { visualIndex: candidate.visualIndex, text: candidate.text.trim() }
    }),
  }
}

export function visionAdapterMaxInputCharacters(maxTransportBytes: number): number {
  if (!Number.isSafeInteger(maxTransportBytes) || maxTransportBytes <= 0) throw new TypeError('invalid vision transport budget')
  const dataUrlCharacters = 4 * Math.ceil(maxTransportBytes / 3) + 64 * MAX_VISUALS
  return Math.max(MIN_VISION_MESSAGE_CHARACTERS, Math.ceil(dataUrlCharacters / 32))
}

async function normalizeForVision(
  source: Uint8Array,
  maxBytes: number,
  budget: ImageEvidenceProvider['budget'],
): Promise<Uint8Array> {
  let dimension = budget.maxDimension
  let quality = budget.jpegQuality
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let output: Buffer
    try {
      output = await sharp(source, {
        failOn: 'warning',
        limitInputPixels: MAX_DECODED_PIXELS,
        sequentialRead: true,
      })
        .rotate()
        .flatten({ background: '#ffffff' })
        .resize({ width: dimension, height: dimension, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality, progressive: false, mozjpeg: false, chromaSubsampling: '4:2:0' })
        .toBuffer()
    } catch {
      throw new DocumentExtractionError('INVALID_DOCUMENT')
    }
    if (output.byteLength <= maxBytes) return output
    if (dimension > MIN_NORMALIZED_DIMENSION) {
      dimension = Math.max(MIN_NORMALIZED_DIMENSION, Math.floor(dimension * 0.7))
    } else if (quality > MIN_JPEG_QUALITY) {
      quality = Math.max(MIN_JPEG_QUALITY, quality - 10)
    } else {
      break
    }
  }
  throw new LlmProviderError('LLM_INPUT_TOO_LARGE', false)
}

function toDataUrl(bytes: Uint8Array): string {
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`
}

function validateProvider(provider: ImageEvidenceProvider): void {
  if (!provider.identity.providerKey || !/luna/iu.test(provider.identity.model)
    || !provider.identity.profileVersion || !provider.identity.adapterVersion
    || !Number.isSafeInteger(provider.budget.maxTransportBytes) || provider.budget.maxTransportBytes <= 0
    || !Number.isSafeInteger(provider.budget.maxDimension) || provider.budget.maxDimension < MIN_NORMALIZED_DIMENSION
    || !Number.isSafeInteger(provider.budget.jpegQuality)
    || provider.budget.jpegQuality < MIN_JPEG_QUALITY || provider.budget.jpegQuality > 90) {
    throw new TypeError('invalid product vision provider configuration')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
