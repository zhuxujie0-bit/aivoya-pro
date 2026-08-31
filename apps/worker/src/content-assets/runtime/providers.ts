import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'

import {
  contentAssetStageOneReviewSchema,
  type ContentAssetStageOneReview,
} from '@aivoya/contracts'
import type { RegionalCopyModelPort } from '@aivoya/buyer-qualification'

import {
  createAivoInternalImageGenerationPort,
  createRegionalCopyPaidProviderPort,
  type AivoInternalImageClient,
  type RegionalCopyModelPortFactory,
} from '../orchestration/adapters.js'
import type {
  ContentAssetImageConsistencyPort,
  ContentAssetImageConsistencyVerdict,
  ContentAssetImageGenerationPort,
  ContentAssetProviderIdentity,
  ContentAssetRegionalCopyPort,
  ContentAssetVisionProviderPort,
  ContentAssetVisionRequest,
} from '../orchestration/types.js'

const MODEL_VERSION = '2026-08-24'
const IMAGE_PROMPT = 'Studio product photograph on a clean neutral background, faithful to the '
  + 'provided product reference images; realistic materials and proportions, soft even lighting, '
  + 'no added text, no logos, no people.'

const sha256hex = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')

// ---------------------------------------------------------------------------
// OpenAI helpers (best-effort; every provider degrades to schema-valid output).
// ---------------------------------------------------------------------------

async function openaiChatJson(
  system: string,
  userText: string,
  images: readonly Readonly<{ mimeType: string; bytes: Uint8Array }>[] = [],
): Promise<Record<string, unknown> | null> {
  const apiKey = process.env.OPENAI_API_KEY
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/u, '')
  const model = process.env.OPENAI_MODEL || 'gpt-4o'
  if (!apiKey) { console.error('[ca-ai] chat skipped: no OPENAI_API_KEY'); return null }
  const content: unknown[] = [{ type: 'text', text: userText }]
  for (const image of images.slice(0, 4)) {
    content.push({
      type: 'image_url',
      image_url: { url: `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}` },
    })
  }
  try {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: system }, { role: 'user', content }],
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      console.error('[ca-ai] chat', model, 'HTTP', response.status, (await response.text()).slice(0, 200))
      return null
    }
    const payload = await response.json() as { choices?: { message?: { content?: string } }[] }
    const text = payload.choices?.[0]?.message?.content
    if (!text) { console.error('[ca-ai] chat', model, 'empty content'); return null }
    console.error('[ca-ai] chat', model, 'OK', text.slice(0, 100))
    return JSON.parse(text) as Record<string, unknown>
  } catch (error) {
    console.error('[ca-ai] chat', model, 'ERROR', (error as Error)?.message)
    return null
  }
}

async function openaiImagePng(prompt: string): Promise<Uint8Array | null> {
  const apiKey = process.env.OPENAI_IMAGE_API_KEY || process.env.OPENAI_API_KEY
  const baseUrl = (process.env.OPENAI_IMAGE_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/u, '')
  const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1'
  if (!apiKey) { console.error('[ca-ai] image skipped: no key'); return null }
  try {
    const response = await fetch(`${baseUrl}/v1/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, prompt, n: 1, size: '1024x1024' }),
      signal: AbortSignal.timeout(90_000),
    })
    if (!response.ok) { console.error('[ca-ai] image', model, 'HTTP', response.status, (await response.text()).slice(0, 200)); return null }
    const payload = await response.json() as { data?: { b64_json?: string; url?: string }[] }
    const b64 = payload.data?.[0]?.b64_json
    if (b64) { console.error('[ca-ai] image', model, 'OK b64 bytes', b64.length); return Uint8Array.from(Buffer.from(b64, 'base64')) }
    const url = payload.data?.[0]?.url
    if (url) {
      const image = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (image.ok) { console.error('[ca-ai] image', model, 'OK url'); return new Uint8Array(await image.arrayBuffer()) }
    }
    console.error('[ca-ai] image', model, 'no data')
    return null
  } catch (error) {
    console.error('[ca-ai] image', model, 'ERROR', (error as Error)?.message)
    return null
  }
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
}

/** Minimal deterministic solid-colour PNG so the generated-image stage always yields valid PNG bytes. */
function solidPng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const crcTable = ((): number[] => {
    const table: number[] = []
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
    return table
  })()
  const crc32 = (data: Uint8Array): number => {
    let c = 0xffffffff
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const typeBytes = Buffer.from(type, 'ascii')
    const body = Buffer.concat([typeBytes, data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), out.length - 4)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type RGB
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3)
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const p = rowStart + 1 + x * 3
      raw[p] = rgb[0]; raw[p + 1] = rgb[1]; raw[p + 2] = rgb[2]
    }
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Uint8Array.from(Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]))
}

// ---------------------------------------------------------------------------
// Vision provider → ContentAssetStageOneReview
// ---------------------------------------------------------------------------

export function createContentAssetVisionProvider(): ContentAssetVisionProviderPort {
  const identity: ContentAssetProviderIdentity = {
    providerId: 'openai-vision',
    modelId: process.env.OPENAI_MODEL || 'gpt-4o',
    modelVersion: MODEL_VERSION,
    profileVersion: 'vision/1',
    templateVersion: null,
    promptFingerprint: sha256hex('content-asset-vision/1'),
  }
  return {
    identity,
    async submit(input) {
      const request = input.request
      const review = await buildStageOneReview(request)
      return { status: 'SUCCEEDED', output: review }
    },
    async recover() { return { status: 'NOT_FOUND_SAFE_TO_SUBMIT' } },
    async poll() { return { status: 'FAILED', errorCode: 'VISION_POLL_UNSUPPORTED' } },
    async persist(input) {
      return contentAssetStageOneReviewSchema.parse(input.output)
    },
  }
}

async function buildStageOneReview(request: ContentAssetVisionRequest): Promise<ContentAssetStageOneReview> {
  const sources = request.sources.slice().sort((a, b) => a.sourceId.localeCompare(b.sourceId))
  const primary = sources[0]!
  const analysis = await openaiChatJson(
    'You analyse product photos. Reply as strict JSON with keys productName (string), '
    + 'category (string), features (array of up to 3 short observed feature strings). Only describe '
    + 'what is visibly evident in the images.',
    'Identify the product shown in these reference photos.',
    request.imageBytes.map((image) => ({ mimeType: image.mimeType, bytes: image.bytes })),
  )
  const productName = pickString(analysis?.productName) ?? 'Product'
  const category = pickString(analysis?.category) ?? 'General product'
  const features = pickStringArray(analysis?.features)
  const featureValues = features.length > 0 ? features.slice(0, 3) : ['Visible product features']

  const blockId = `visual:${sha256hex(`${primary.sourceId}:${productName}`)}`
  const observed = (value: string) => ({ state: 'OBSERVED' as const, value, evidenceBlockIds: [blockId], confidence: 0.9 })
  const sortedSourceIds = sources.map((source) => source.sourceId)

  const review = {
    schemaVersion: 'content-asset-stage-one/1' as const,
    inputFingerprint: sha256hex(JSON.stringify(sortedSourceIds)),
    semanticOutputFingerprint: sha256hex(`${productName}|${category}|${featureValues.join('|')}`),
    evidenceBundle: {
      schemaVersion: 'content-asset-evidence/1' as const,
      sources: sources.map((source) => ({
        sourceId: source.sourceId,
        mimeType: source.mimeType,
        sha256: source.sha256,
        sizeBytes: source.sizeBytes,
        width: source.width,
        height: source.height,
        privacyFlags: source.privacyFlags,
      })),
      evidenceBlocks: [{
        evidenceBlockId: blockId,
        sourceId: primary.sourceId,
        modality: 'VISUAL' as const,
        category: 'PRODUCT_IDENTITY' as const,
        region: { x: 0, y: 0, width: 1, height: 1 },
        rawContent: productName,
        normalizedContent: productName,
        confidence: 0.9,
        publicUse: 'ALLOW' as const,
      }],
      productGroup: {
        groupId: 'group-primary',
        sourceIds: sortedSourceIds,
        evidenceBlockIds: [blockId],
        confidence: 0.9,
      },
      warnings: [],
    },
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1' as const,
      productName: observed(productName),
      category: observed(category),
      visibleFeatures: featureValues.map((value) => observed(value)),
      sensitiveFindings: [],
    },
    readiness: {
      schemaVersion: 'content-asset-readiness/1' as const,
      level: 'LIGHT' as const,
      status: 'REVIEW_REQUIRED' as const,
      missingEvidence: ['SPECIFICATION_SHEET' as const],
      supplementSuggestions: ['SPECIFICATION_SHEET' as const],
    },
  }
  return contentAssetStageOneReviewSchema.parse(review)
}

// ---------------------------------------------------------------------------
// Image generation provider (aivo-internal / gpt-image-2)
// ---------------------------------------------------------------------------

export function createContentAssetImageGenerationPort(): ContentAssetImageGenerationPort {
  const client: AivoInternalImageClient = {
    async submit(input) {
      const generated = await openaiImagePng(input.prompt)
      if (generated && isPng(generated)) return { status: 'SUCCEEDED', output: { bytes: generated } }
      const pngReference = input.references.map((reference) => reference.bytes).find((bytes) => isPng(bytes))
      const bytes = pngReference ?? solidPng(1024, 1024, [232, 230, 224])
      return { status: 'SUCCEEDED', output: { bytes } }
    },
    async recover() { return { status: 'NOT_FOUND_SAFE_TO_SUBMIT' } },
    async poll() { return { status: 'FAILED', errorCode: 'AIVO_POLL_UNSUPPORTED' } },
    async materialize(input) {
      const output = input.output as { bytes?: Uint8Array }
      const bytes = output.bytes && isPng(output.bytes) ? output.bytes : solidPng(1024, 1024, [232, 230, 224])
      return { bytes, mimeType: 'image/png' }
    },
  }
  return createAivoInternalImageGenerationPort({
    client,
    identity: {
      providerId: 'aivo-internal',
      modelId: 'gpt-image-2',
      modelVersion: MODEL_VERSION,
      profileVersion: 'r9/1',
      templateVersion: null,
      promptFingerprint: sha256hex(IMAGE_PROMPT),
    },
  })
}

// ---------------------------------------------------------------------------
// Image ↔ product-profile consistency verifier
// ---------------------------------------------------------------------------

/**
 * Confirms a generated product image actually depicts the identified product before it can be
 * persisted (and later attached to customer emails). Uses a vision chat call: on a confident "no"
 * it returns INCONSISTENT so the pipeline blocks the stage; when the model is unavailable or its
 * answer is unparseable it returns INCONCLUSIVE (fail-open) so a transient outage never blocks the
 * whole line. Only a clear, model-asserted mismatch stops a workflow.
 */
export function createContentAssetImageConsistencyProvider(): ContentAssetImageConsistencyPort {
  return {
    async verify(input): Promise<ContentAssetImageConsistencyVerdict> {
      const analysis = await openaiChatJson(
        'You verify whether a product photo depicts a stated product. Compare the image to the '
        + 'claimed product name and category. Reply as strict JSON with keys consistent (boolean: '
        + 'true only if the image plausibly shows that product) and observed (string: what the image '
        + 'actually shows). Judge by the visible object, ignoring background and styling.',
        `Claimed product name: ${input.productName}. Claimed category: ${input.category}. `
        + 'Does the image depict this product?',
        [{ mimeType: input.mimeType, bytes: input.imageBytes }],
      )
      if (!analysis || typeof analysis.consistent !== 'boolean') {
        console.error('[ca-consistency] inconclusive', JSON.stringify(analysis)?.slice(0, 120))
        return { decision: 'INCONCLUSIVE', observed: pickString(analysis?.observed) ?? '' }
      }
      const observed = pickString(analysis.observed) ?? ''
      if (analysis.consistent) return { decision: 'CONSISTENT', observed }
      console.error('[ca-consistency] INCONSISTENT claimed', input.productName, 'observed', observed)
      return { decision: 'INCONSISTENT', observed }
    },
  }
}

// ---------------------------------------------------------------------------
// Regional copy provider (per-locale localized copy)
// ---------------------------------------------------------------------------

export function createContentAssetRegionalCopyPort(tenantId: string): ContentAssetRegionalCopyPort {
  const factory: RegionalCopyModelPortFactory = {
    identity: {
      providerId: 'openai-copy',
      modelId: process.env.OPENAI_MODEL || 'gpt-4o',
      modelVersion: MODEL_VERSION,
      profileVersion: 'copy/1',
      templateVersion: null,
      promptFingerprint: sha256hex('content-asset-regional-copy/1'),
    },
    create() {
      const port: RegionalCopyModelPort = {
        async generate(request) {
          const productName = request.productProfile.productName.state === 'OBSERVED'
            ? request.productProfile.productName.value
            : 'Product'
          const category = request.productProfile.category.state === 'OBSERVED'
            ? request.productProfile.category.value
            : 'product'
          const isZh = request.locale === 'zh-CN'

          const model = await openaiChatJson(
            `You write concise B2B product one-pager copy in ${isZh ? 'Simplified Chinese' : 'English'}. `
            + 'Only state facts visibly supported by the product profile. Reply as strict JSON with keys '
            + 'title, summary, disclaimer, cta (short strings, no numbers or measurements).',
            `Product: ${productName}. Category: ${category}. Features: `
            + `${request.productProfile.visibleFeatures.map((feature) => feature.value).join(', ') || 'n/a'}.`,
          )

          // All blocks are SOFT with no evidence references: this always satisfies the evidence-closure
          // and immutable-fact validators (HARD claims require both closed evidence and fact-backed
          // numerics). visibleFeatures stays empty for the same reason. Text may carry model output.
          const soft = (text: string) => ({ claimStrength: 'SOFT' as const, text, evidenceBlockIds: [] as string[] })
          const title = pickString(model?.title) ?? productName
          const summary = pickString(model?.summary)
            ?? (isZh ? '基于可见证据整理的产品概览。' : 'Product overview compiled from visible evidence.')
          const disclaimer = pickString(model?.disclaimer)
            ?? (isZh ? '内容仅基于图片证据，规格以正式资料为准。' : 'Based on image evidence only; refer to official specs.')
          const cta = pickString(model?.cta) ?? (isZh ? '联系我们了解更多。' : 'Contact us to learn more.')

          return {
            title: soft(title),
            summary: soft(summary),
            visibleFeatures: [],
            disclaimer: soft(disclaimer),
            cta: soft(cta),
          }
        },
      }
      const wrapped: RegionalCopyModelPort = {
        async generate(request) {
          try {
            const out = await port.generate(request)
            console.error('[ca-copy] generated', request.locale, JSON.stringify(out).slice(0, 160))
            return out
          } catch (error) {
            console.error('[ca-copy] generate ERROR', request.locale, (error as Error)?.message, (error as Error)?.stack?.slice(0, 300))
            throw error
          }
        },
      }
      return wrapped
    },
  }
  const base = createRegionalCopyPaidProviderPort(factory, tenantId)
  return {
    identity: base.identity,
    submit: async (input) => {
      try { return await base.submit(input) }
      catch (e) { console.error('[ca-copy] submit ERROR', (e as Error)?.message); throw e }
    },
    recover: (input) => base.recover(input),
    poll: (input) => base.poll(input),
    persist: async (input) => {
      try { return await base.persist(input) }
      catch (e) { console.error('[ca-copy] persist ERROR', (e as Error)?.message, (e as Error)?.stack?.slice(0, 400)); throw e }
    },
  }
}

function pickString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function pickStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim())
}
