import { randomUUID } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import {
  ProductImageAnalysisSchema,
  SearchImageAnalysisSchema,
  type SearchImageAnalysis,
} from '@aivoya/contracts'
import { UploadStore, withTenantTransaction } from '@aivoya/database'
import type { LlmProvider, ObjectStorageProvider } from '@aivoya/provider-sdk'
import type { AuthContext } from '../auth/auth-context.js'
import { OBJECT_STORAGE_PROVIDER } from '../uploads/uploads.service.js'
import { LEAD_SEARCH_LLM_PROVIDER } from './lead-search-planner.service.js'
import { ANALYZE_IMAGE_PROMPT } from './lead-search-prompts.js'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type LeadSearchImageErrorCode =
  | 'IMAGE_UPLOAD_NOT_FOUND'
  | 'IMAGE_UPLOAD_NOT_READY'
  | 'IMAGE_TYPE_UNSUPPORTED'
  | 'IMAGE_TOO_LARGE'

export class LeadSearchImageError extends Error {
  constructor(readonly code: LeadSearchImageErrorCode) {
    super(code)
    this.name = 'LeadSearchImageError'
  }
}

@Injectable()
export class LeadSearchImageService {
  constructor(
    @Inject(OBJECT_STORAGE_PROVIDER) private readonly storage: ObjectStorageProvider,
    @Inject(UploadStore) private readonly uploads: UploadStore,
    @Inject(LEAD_SEARCH_LLM_PROVIDER) private readonly llm: LlmProvider,
  ) {}

  async analyze(
    auth: AuthContext,
    requestId: string,
    uploadId: string,
    signal: AbortSignal,
  ): Promise<SearchImageAnalysis> {
    const upload = await withTenantTransaction({
      tenantId: auth.tenantId, actorId: auth.actorId, requestId,
    }, (tx) => this.uploads.get(tx, uploadId))
    if (!upload) throw new LeadSearchImageError('IMAGE_UPLOAD_NOT_FOUND')
    if (upload.status !== 'COMPLETED' || !upload.detectedMimeType || !upload.verifiedSize || !upload.sha256) {
      throw new LeadSearchImageError('IMAGE_UPLOAD_NOT_READY')
    }
    if (!allowedMimeTypes.has(upload.detectedMimeType)) {
      throw new LeadSearchImageError('IMAGE_TYPE_UNSUPPORTED')
    }
    if (upload.verifiedSize > BigInt(MAX_IMAGE_BYTES)) {
      throw new LeadSearchImageError('IMAGE_TOO_LARGE')
    }
    const stream = await this.storage.getObject({ key: upload.objectKey }, {
      tenantId: auth.tenantId, requestId, signal,
    })
    const bytes = await readBounded(stream, MAX_IMAGE_BYTES)
    const completion = await this.llm.completeStructured({
      schemaName: 'product_image_analysis',
      jsonSchema: productImageAnalysisJsonSchema,
      messages: [{ role: 'user', content: [
        { type: 'text', text: ANALYZE_IMAGE_PROMPT },
        {
          type: 'image_url',
          image_url: {
            url: `data:${upload.detectedMimeType};base64,${Buffer.from(bytes).toString('base64')}`,
            detail: 'low',
          },
        },
      ] }],
      parse: (value) => ProductImageAnalysisSchema.parse(value),
    }, { tenantId: auth.tenantId, requestId, signal })
    return SearchImageAnalysisSchema.parse({
      uploadId,
      image: {
        localAssetId: randomUUID(), uploadId, sha256: upload.sha256,
        mimeType: upload.detectedMimeType, size: Number(upload.verifiedSize),
      },
      analysis: completion.value,
    })
  }
}

async function readBounded(stream: ReadableStream<Uint8Array>, maximum: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maximum) throw new LeadSearchImageError('IMAGE_TOO_LARGE')
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

const productImageAnalysisJsonSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    productNames: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8 },
    visibleAttributes: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    probableCategories: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    applications: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    alternativeInterpretations: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: [
    'productNames', 'visibleAttributes', 'probableCategories', 'applications',
    'alternativeInterpretations', 'confidence',
  ],
} as const
