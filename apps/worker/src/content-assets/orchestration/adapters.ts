import {
  validateContentAssetRegionalCopy,
  type RegionalCopyModelPort,
} from '@aivoya/buyer-qualification'
import {
  contentAssetImageSourceSchema,
  type ContentAssetRegionalCopyInput,
  type UploadView,
} from '@aivoya/contracts'
import { LlmProviderError } from '@aivoya/provider-sdk'

import {
  PaidProviderSubmissionUnknownError,
  PaidProviderTerminalPersistError,
  type PaidProviderPollResult,
  type PaidProviderRecoveryResult,
  type PaidProviderSubmitResult,
} from './paid-provider-stage.js'
import type {
  ContentAssetImageGenerationPort,
  ContentAssetImageGenerationRequest,
  ContentAssetProviderIdentity,
  ContentAssetRegionalCopyPort,
  ContentAssetUploadAdmissionPort,
  PersistedGeneratedImage,
} from './types.js'

export type ExistingContentAssetUploadAdmission = (
  uploads: readonly UploadView[],
) => Readonly<{
  accepted: readonly Readonly<{
    sourceId: string
    originalName: string
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
    sha256: string
    sizeBytes: number
  }>[]
  rejected: readonly Readonly<{ sourceId: string; code: string }>[]
}>

export function createExistingUploadAdmissionPort(
  admission: ExistingContentAssetUploadAdmission,
): ContentAssetUploadAdmissionPort {
  return {
    async admit(candidates) {
      const bySourceId = new Map(candidates.map((candidate) => [candidate.upload.id, candidate]))
      const result = admission(candidates.map(({ upload }) => upload))
      return {
        accepted: result.accepted.map((accepted) => {
          const candidate = bySourceId.get(accepted.sourceId)
          if (!candidate) throw new Error('CONTENT_ASSET_ADMISSION_SOURCE_UNKNOWN')
          return {
            source: contentAssetImageSourceSchema.parse({
              sourceId: accepted.sourceId,
              mimeType: accepted.mimeType,
              sha256: accepted.sha256,
              sizeBytes: accepted.sizeBytes,
              width: candidate.width,
              height: candidate.height,
              privacyFlags: candidate.privacyFlags,
            }),
            artifact: candidate.inputArtifact,
          }
        }).sort((left, right) => left.source.sourceId.localeCompare(right.source.sourceId)),
        rejected: result.rejected
          .map((rejection) => ({ ...rejection }))
          .sort((left, right) => left.sourceId.localeCompare(right.sourceId)),
      }
    },
  }
}

export type AivoInternalSubmitInput = Readonly<{
  operation: 'product-image'
  inputMode: 'VISUAL_REFERENCE' | 'TEXT_GROUNDED'
  requestKeyHash: string
  prompt: string
  model: ContentAssetProviderIdentity['modelId']
  quality: 'high'
  size: 'auto'
  n: 1
  outputFormat: 'png'
  references: ContentAssetImageGenerationRequest['references']
  angles?: ContentAssetImageGenerationRequest['angles']
}>

export interface AivoInternalImageClient {
  submit(input: AivoInternalSubmitInput): Promise<PaidProviderSubmitResult<unknown>>
  recover(input: Readonly<{ requestKeyHash: string }>): Promise<PaidProviderRecoveryResult>
  poll(input: Readonly<{ operationId: string }>): Promise<PaidProviderPollResult<unknown>>
  materialize(input: Readonly<{ output: unknown; signal: AbortSignal }>): Promise<PersistedGeneratedImage>
}

export class AivoInternalTerminalError extends PaidProviderTerminalPersistError {
  constructor(code: string) {
    super(code)
    this.name = 'AivoInternalTerminalError'
  }
}

export function createAivoInternalImageGenerationPort(options: Readonly<{
  client: AivoInternalImageClient
  identity: ContentAssetProviderIdentity
}>): ContentAssetImageGenerationPort {
  if (options.identity.providerId !== 'aivo-internal'
    || options.identity.modelId !== 'gpt-image-2'
    || !options.identity.modelVersion.trim()
    || !options.identity.profileVersion.trim()
    || !/^[a-f0-9]{64}$/u.test(options.identity.promptFingerprint)) {
    throw new TypeError('AIVO_INTERNAL_IMAGE_IDENTITY_INVALID')
  }
  return {
    identity: Object.freeze({ ...options.identity }),
    async submit(input) {
      if ((input.request.inputMode === 'VISUAL_REFERENCE' && input.request.references.length < 1)
        || (input.request.inputMode === 'TEXT_GROUNDED' && input.request.references.length !== 0)
        || !input.request.promptProfileVersion.trim()) {
        throw new AivoInternalTerminalError('AIVO_INTERNAL_R11_REQUEST_INVALID')
      }
      try {
        return await options.client.submit({
          operation: 'product-image',
          inputMode: input.request.inputMode,
          requestKeyHash: input.requestKeyHash,
          prompt: input.request.prompt,
          model: options.identity.modelId,
          quality: 'high',
          size: 'auto',
          n: 1,
          outputFormat: 'png',
          references: input.request.references,
          ...(input.request.angles?.length ? { angles: input.request.angles } : {}),
        })
      } catch (error) {
        if (error instanceof AivoInternalTerminalError) throw error
        throw new PaidProviderSubmissionUnknownError()
      }
    },
    async recover(input) {
      try {
        return await options.client.recover({ requestKeyHash: input.requestKeyHash })
      } catch {
        return { status: 'UNKNOWN' }
      }
    },
    async poll(input) {
      return await options.client.poll({ operationId: input.operationId })
    },
    async persist(input) {
      const materialized = await options.client.materialize({ output: input.output, signal: input.signal })
      if (materialized.mimeType !== 'image/png' || materialized.bytes.byteLength < 1) {
        throw new AivoInternalTerminalError('AIVO_INTERNAL_IMAGE_OUTPUT_INVALID')
      }
      return materialized
    },
  }
}

export type RegionalCopyModelPortFactory = Readonly<{
  identity: ContentAssetProviderIdentity
  create(context: Readonly<{
    tenantId: string
    requestId: string
    signal: AbortSignal
  }>): RegionalCopyModelPort
}>

export function createRegionalCopyPaidProviderPort(
  factory: RegionalCopyModelPortFactory,
  tenantId: string,
): ContentAssetRegionalCopyPort {
  return {
    identity: factory.identity,
    async submit(input) {
      try {
        const raw = await factory.create({
          tenantId,
          requestId: input.requestKeyHash,
          signal: input.signal,
        }).generate({
          locale: input.request.locale,
          inputMode: input.request.inputMode ?? 'VISUAL_REFERENCE',
          profileReviewStatus: input.request.profileReviewStatus,
          productProfile: input.request.productProfile,
          evidenceRefs: input.request.evidenceRefs,
          immutableFacts: input.request.immutableFacts,
          regionProfileVersion: input.request.regionProfileVersion,
          ...(input.request.companyVoiceVersion
            ? { companyVoiceVersion: input.request.companyVoiceVersion }
            : {}),
          promptProfileVersion: input.request.promptProfileVersion,
          modelProfileVersion: input.request.modelProfileVersion,
          semanticPrecedence: [
            'FACT_AND_COMPLIANCE', 'LOCALE', 'COMPANY_VOICE', 'PRODUCT_FAMILY', 'GENERIC',
          ],
        })
        return { status: 'SUCCEEDED', output: { request: input.request, raw } }
      } catch (error) {
        if (error instanceof LlmProviderError && error.retryable) {
          throw new PaidProviderSubmissionUnknownError()
        }
        throw error
      }
    },
    async recover() {
      return { status: 'UNRECOVERABLE' }
    },
    async poll() {
      return { status: 'FAILED', errorCode: 'REGIONAL_COPY_OPERATION_UNSUPPORTED' }
    },
    async persist(input) {
      const output = input.output as { request?: ContentAssetRegionalCopyInput; raw?: unknown }
      if (!output.request) throw new Error('CONTENT_ASSET_REGIONAL_COPY_OUTPUT_INVALID')
      return validateContentAssetRegionalCopy(output.request, output.raw)
    },
  }
}
