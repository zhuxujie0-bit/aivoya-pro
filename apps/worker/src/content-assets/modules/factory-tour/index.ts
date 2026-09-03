import { createHash } from 'node:crypto'
import { FACTORY_TOUR_AIVO_PROFILE_VERSION } from '@aivoya/contracts'

import type {
  ContentAssetFixedModule,
  FactoryTourFixedGenerationInput,
  FactoryTourLiveGenerationMaterial,
  FixedGenerationProviderOperationCheckpoint,
} from '../types.js'
import {
  AivoStoryboardVideoProviderError,
  type AivoStoryboardVideoProvider,
} from './aivo-video-provider.js'
import {
  inspectAivoFactoryTourMp4,
  type AivoFactoryTourMp4Inspector,
} from './aivo-mp4-inspector.js'

export { createAivoStoryboardVideoProvider } from './aivo-video-provider.js'
export type { AivoStoryboardVideoProvider } from './aivo-video-provider.js'

export const AIVO_FACTORY_TOUR_PROFILE_VERSION = FACTORY_TOUR_AIVO_PROFILE_VERSION
const AIVO_PROVIDER_ID = 'aivo-public-api' as const
const ASPECT_RATIO = '16:9' as const
const DURATION = 8 as const
const MODEL = 'auto' as const
const SOURCE_URL_TTL_SECONDS = 3_600

export type FactoryTourProviderOperationCheckpoint = FixedGenerationProviderOperationCheckpoint

export type FactoryTourSourceSigner = (input: Readonly<{
  objectKey: string
  signingDate: Date
  expiresInSeconds: number
  signal: AbortSignal
}>) => Promise<Readonly<{ url: string }>>

export type AivoFactoryTourModuleDependencies = Readonly<{
  provider: AivoStoryboardVideoProvider
  signSource: FactoryTourSourceSigner
  inspectOutput?: AivoFactoryTourMp4Inspector
}>

export class AivoFactoryTourModuleError extends Error {
  constructor(
    readonly code: 'AIVO_FACTORY_TOUR_OPERATION_CONFLICT' | 'AIVO_FACTORY_TOUR_SOURCE_IMAGES_REQUIRED',
    readonly retryable = false,
  ) {
    super(code)
    this.name = 'AivoFactoryTourModuleError'
  }
}

export function createAivoFactoryTourModule(
  dependencies: AivoFactoryTourModuleDependencies,
): ContentAssetFixedModule<FactoryTourFixedGenerationInput, FactoryTourLiveGenerationMaterial> {
  const inspectOutput = dependencies.inspectOutput ?? inspectAivoFactoryTourMp4
  return {
    contentType: 'FACTORY_TOUR',
    assetKind: 'VIDEO',
    jobType: 'content.asset.fixed-generation.v1',
    isFixedFixture: false,
    artifactKey: 'factory-tour.mp4',
    changeNote: 'Provider-generated Aivo storyboard factory tour',
    titleFor() {
      return '工厂巡礼'
    },
    async generate(input): Promise<FactoryTourLiveGenerationMaterial> {
      const sourceFiles = input.sourceFiles.filter(({ mimeType }) => isSupportedImageMimeType(mimeType))
      if (sourceFiles.length < 2 || sourceFiles.length > 8) {
        throw new AivoFactoryTourModuleError('AIVO_FACTORY_TOUR_SOURCE_IMAGES_REQUIRED')
      }
      const requestFingerprint = digest(canonicalJson({
        schemaVersion: 'factory-tour-aivo-request/1',
        tenantId: input.tenantId,
        productId: input.productId,
        generationRecordId: input.generationRecordId,
        profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
        operation: 'storyboard',
        aspectRatio: ASPECT_RATIO,
        duration: DURATION,
        model: MODEL,
        sourceFiles: sourceFiles.map(({ id, mimeType, sha256 }) => ({ id, mimeType, sha256 })),
      }))
      const idempotencyKey = `aivoya-ft-${digest(canonicalJson({
        tenantId: input.tenantId,
        generationRecordId: input.generationRecordId,
        profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
      }))}`
      const requestKeyHash = digest(idempotencyKey)
      let checkpoint = input.operationCheckpoint
      if (checkpoint) assertMatchingCheckpoint(checkpoint, requestFingerprint, requestKeyHash)
      else {
        const imageUrls = await Promise.all(sourceFiles.map(async ({ objectKey }) => {
          const signed = await dependencies.signSource({
            objectKey,
            signingDate: input.sourceSigningDate,
            expiresInSeconds: SOURCE_URL_TTL_SECONDS,
            signal: input.signal,
          })
          return signed.url
        }))
        const submitted = await dependencies.provider.submit({
          workspaceId: input.tenantId,
          prompt: factoryTourPrompt(),
          imageUrls,
          aspectRatio: ASPECT_RATIO,
          duration: DURATION,
          model: MODEL,
          metadata: { profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION, requestFingerprint },
          idempotencyKey,
          signal: input.signal,
        })
        checkpoint = await input.persistProviderOperation({
          operationId: submitted.operationId,
          requestFingerprint,
          requestKeyHash,
          profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
        })
        assertMatchingCheckpoint(checkpoint, requestFingerprint, requestKeyHash)
      }

      const result = await dependencies.provider.poll({
        workspaceId: input.tenantId,
        operationId: checkpoint.operationId,
        signal: input.signal,
      })
      if (result.generationParameters.aspectRatio !== ASPECT_RATIO
        || result.generationParameters.duration !== DURATION) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_PROVIDER_PARAMETERS_MISMATCH', false)
      }
      const downloaded = await dependencies.provider.download({ outputUrl: result.outputUrl, signal: input.signal })
      const media = await inspectOutput({ bytes: downloaded.bytes, signal: input.signal })
      return {
        bytes: downloaded.bytes,
        mimeType: downloaded.mimeType,
        filename: 'factory-tour-aivo.mp4',
        truthLabel: 'PROVIDER_GENERATED',
        provenance: {
          providerId: AIVO_PROVIDER_ID,
          operation: 'storyboard',
          operationId: checkpoint.operationId,
          modelId: result.modelId,
          profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
          requestFingerprint,
          requestKeyHash,
          generationParameters: result.generationParameters,
        },
        media,
      }
    },
  }
}

/** Descriptor only; the production processor injects createAivoFactoryTourModule. */
export const factoryTourModule: ContentAssetFixedModule<
  FactoryTourFixedGenerationInput,
  FactoryTourLiveGenerationMaterial
> = {
  contentType: 'FACTORY_TOUR',
  assetKind: 'VIDEO',
  jobType: 'content.asset.fixed-generation.v1',
  isFixedFixture: false,
  artifactKey: 'factory-tour.mp4',
  changeNote: 'Provider-generated Aivo storyboard factory tour',
  titleFor() {
    return '工厂巡礼'
  },
  async generate(): Promise<never> {
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_NOT_CONFIGURED', false)
  },
}

function assertMatchingCheckpoint(
  checkpoint: FactoryTourProviderOperationCheckpoint,
  requestFingerprint: string,
  requestKeyHash: string,
): void {
  if (checkpoint.requestFingerprint !== requestFingerprint
    || checkpoint.requestKeyHash !== requestKeyHash
    || checkpoint.profileVersion !== AIVO_FACTORY_TOUR_PROFILE_VERSION
    || !checkpoint.operationId.trim()) {
    throw new AivoFactoryTourModuleError('AIVO_FACTORY_TOUR_OPERATION_CONFLICT')
  }
}

function factoryTourPrompt(): string {
  return [
    'Create a concise product factory-tour visualization grounded only in the supplied reference images.',
    'Preserve visible product identity and manufacturing details.',
    'Do not invent certifications, test results, facilities, brands, awards, or performance claims.',
    'Use professional industrial camera movement and no on-screen factual claims.',
  ].join(' ')
}

function isSupportedImageMimeType(value: string): boolean {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp'
}

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
