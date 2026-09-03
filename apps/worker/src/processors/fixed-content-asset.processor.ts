import { createHash, randomUUID } from 'node:crypto'

import {
  FIXED_CONTENT_ASSET_JOB_TYPE,
  fixedContentAssetJobInputSchema,
  fixedContentAssetJobResultSchema,
} from '@aivoya/contracts'
import type { DigitalHumanRecoveryState } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'

import {
  FixedGenerationSnapshotError,
  parseFixedGenerationRequestSnapshot,
  type FixedContentAssetObjectStorePort,
} from '../content-assets/fixed/index.js'
import {
  AivoFactoryTourModuleError,
} from '../content-assets/modules/factory-tour/index.js'
import { AivoStoryboardVideoProviderError } from '../content-assets/modules/factory-tour/aivo-video-provider.js'
import {
  getFixedContentAssetModule,
  type ContentAssetFixedModule,
  type DigitalHumanFixedGenerationInput,
  type DigitalHumanLiveGenerationMaterial,
  type FactoryTourFixedGenerationInput,
  type FactoryTourLiveGenerationMaterial,
  type FixedGenerationProviderOperationCheckpoint,
} from '../content-assets/modules/index.js'
import { DigitalHumanModuleConfigurationError } from '../content-assets/modules/digital-human/index.js'
import { HeyGenV3ProviderError } from '../content-assets/modules/digital-human/heygen-v3.js'
import { DigitalHumanLiveGenerationError } from '../content-assets/modules/digital-human/live-core.js'
import { DigitalHumanRecoveryPersistenceError } from '../content-assets/modules/digital-human/recovery.js'
import { JobBlockedError, JobExecutionError } from './job-errors.js'
import type { FixedContentAssetJobProcessorResult, JobProcessor, ProcessorContext } from './job-processor.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

type TransactionRunner = typeof withTenantTransaction

export type FixedContentAssetProcessorDependencies = Readonly<{
  objects: FixedContentAssetObjectStorePort
  moduleFor?: (generationType: 'FACTORY_TOUR') => ContentAssetFixedModule<
    FactoryTourFixedGenerationInput,
    FactoryTourLiveGenerationMaterial
  >
  digitalHuman?: Readonly<{
    module: ContentAssetFixedModule<DigitalHumanFixedGenerationInput, DigitalHumanLiveGenerationMaterial>
    recovery: Readonly<{
      load(input: Readonly<{
        tenantId: string
        generationRecordId: string
        backgroundJobId: string
        jobGeneration: number
      }>): Promise<DigitalHumanRecoveryState | null>
    }>
  }>
  /** Injectable for unit tests (mirrors TextGenerationProcessorDependencies.runTransaction); defaults to the real withTenantTransaction. */
  runTransaction?: TransactionRunner
}>

/**
 * Modular processor for FACTORY_TOUR and DIGITAL_HUMAN. FACTORY_TOUR uses the injected Aivo module;
 * DIGITAL_HUMAN uses the injected HeyGen runtime. Neither live route has a local output fallback.
 * Both paths write to object storage, read back, and verify sha256 + byte length before returning a
 * result JobRunner can materialize as a canonical ContentAsset.
 */
export class FixedContentAssetProcessor implements JobProcessor {
  private readonly runTransaction: TransactionRunner
  private readonly moduleFor: NonNullable<FixedContentAssetProcessorDependencies['moduleFor']>

  constructor(private readonly deps: FixedContentAssetProcessorDependencies) {
    this.runTransaction = deps.runTransaction ?? withTenantTransaction
    this.moduleFor = deps.moduleFor ?? (() => getFixedContentAssetModule('FACTORY_TOUR') as ContentAssetFixedModule<
      FactoryTourFixedGenerationInput,
      FactoryTourLiveGenerationMaterial
    >)
  }

  async execute(input: unknown, context: ProcessorContext): Promise<FixedContentAssetJobProcessorResult> {
    const parsedInput = fixedContentAssetJobInputSchema.parse(input)

    const generation = await this.runTransaction(
      { tenantId: context.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() },
      (tx) => tx.generationRecord.findFirst({
        where: {
          tenantId: context.tenantId,
          id: parsedInput.generationRecordId,
          backgroundJobId: context.jobId,
        },
        select: {
          id: true,
          requestSnapshot: true,
          startedAt: true,
          providerKey: true,
          model: true,
          providerOperationId: true,
          providerRequestFingerprint: true,
          providerRequestKeyHash: true,
          providerProfileVersion: true,
          backgroundJob: { select: { requestId: true } },
          inputs: {
            select: { knowledgeVersionId: true, ordinal: true },
            orderBy: { ordinal: 'asc' },
          },
        },
      }),
    )
    if (!generation) {
      throw new JobExecutionError('CONTENT_ASSET_GENERATION_NOT_FOUND', 'CONTENT_ASSET_GENERATION_NOT_FOUND', false)
    }
    let request
    try {
      request = parseFixedGenerationRequestSnapshot(generation.requestSnapshot)
    } catch (error) {
      if (error instanceof FixedGenerationSnapshotError) {
        throw new JobExecutionError(error.message, error.message, false)
      }
      throw error
    }
    if (generation.inputs.length !== request.knowledgeVersionIds.length
      || generation.inputs.some((input, ordinal) =>
        input.ordinal !== ordinal
        || input.knowledgeVersionId !== request.knowledgeVersionIds[ordinal])) {
      throw new JobExecutionError(
        'CONTENT_ASSET_GENERATION_STATE_INVALID',
        'CONTENT_ASSET_GENERATION_STATE_INVALID',
        false,
      )
    }

    const executionBinding = {
      jobId: context.jobId,
      generationRecordId: generation.id,
      generation: context.generation,
    }
    const commonGenerationInput = {
      tenantId: context.tenantId,
      productId: request.productId,
      requestId: generation.backgroundJob.requestId,
      signal: context.signal,
      executionBinding,
      attemptNumber: context.attemptNumber,
      knowledgeVersionIds: request.knowledgeVersionIds,
      evidenceIds: request.evidenceIds,
    }

    let output: FactoryTourLiveGenerationMaterial | DigitalHumanLiveGenerationMaterial
    let digitalOutput: DigitalHumanLiveGenerationMaterial | undefined
    let factoryOutput: FactoryTourLiveGenerationMaterial | undefined
    let artifactKey: string
    if (request.generationType === 'DIGITAL_HUMAN') {
      if (!this.deps.digitalHuman) {
        throw new JobExecutionError('DIGITAL_HUMAN_CONFIG_MISSING', 'DIGITAL_HUMAN_CONFIG_MISSING', false)
      }
      const module = this.deps.digitalHuman.module
      if (module.contentType !== 'DIGITAL_HUMAN' || module.isFixedFixture) {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      let resume: DigitalHumanRecoveryState | null
      try {
        resume = await this.deps.digitalHuman.recovery.load({
          tenantId: context.tenantId,
          generationRecordId: generation.id,
          backgroundJobId: context.jobId,
          jobGeneration: context.generation,
        })
      } catch (error) {
        if (error instanceof DigitalHumanRecoveryPersistenceError) {
          throw new JobExecutionError(error.code, error.code, false)
        }
        throw new JobExecutionError(
          'DIGITAL_HUMAN_RECOVERY_LOAD_FAILED',
          'DIGITAL_HUMAN_RECOVERY_LOAD_FAILED',
          true,
        )
      }
      try {
        digitalOutput = await module.generate({
          ...commonGenerationInput,
          ...(resume === null ? {} : { resume }),
        })
      } catch (error) {
        throw mapDigitalHumanGenerationError(error, context.jobId)
      }
      if (digitalOutput.truthLabel !== 'PROVIDER_GENERATED') {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      if (!/^[A-Za-z0-9_-]{1,256}$/u.test(digitalOutput.videoId)) {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      output = digitalOutput
      artifactKey = `${module.artifactKey}/${generation.id}/generation-${context.generation}/${digitalOutput.videoId}.mp4`
    } else {
      if (!(generation.startedAt instanceof Date) || Number.isNaN(generation.startedAt.getTime())
        || request.truthLabel !== 'PROVIDER_GENERATED'
        || generation.providerKey !== 'aivo-public-api'
        || generation.model !== 'factory-tour-aivo-storyboard/1') {
        throw new JobExecutionError(
          'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
          'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
          false,
        )
      }
      const files = await this.runTransaction(
        { tenantId: context.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() },
        (tx) => tx.productFile.findMany({
          where: {
            tenantId: context.tenantId,
            productId: request.productId,
            id: { in: [...request.sourceFileIds] },
            status: 'PARSED',
            deletedAt: null,
          },
          select: { id: true, objectKey: true, mimeType: true, sha256: true },
        }),
      )
      if (files.length !== request.sourceFileIds.length) {
        throw new JobExecutionError(
          'CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE',
          'CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE',
          false,
        )
      }
      const fileById = new Map(files.map((file) => [file.id, file]))
      const orderedFiles = request.sourceFileIds.map((fileId) => fileById.get(fileId)!)
      if (orderedFiles.some((file, index) => {
        const frozen = request.sourceFiles[index]!
        return file.objectKey !== frozen.objectKey
          || file.mimeType !== frozen.mimeType
          || file.sha256 !== frozen.sha256
      })) {
        throw new JobExecutionError(
          'CONTENT_ASSET_GENERATION_STATE_INVALID',
          'CONTENT_ASSET_GENERATION_STATE_INVALID',
          false,
        )
      }
      const module = this.moduleFor('FACTORY_TOUR')
      if (module.contentType !== 'FACTORY_TOUR' || module.isFixedFixture) {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      try {
        factoryOutput = await module.generate({
          tenantId: context.tenantId,
          productId: request.productId,
          jobId: context.jobId,
          generationRecordId: generation.id,
          sourceSigningDate: generation.startedAt,
          sourceFiles: orderedFiles,
          operationCheckpoint: parseOperationCheckpoint(generation),
          persistProviderOperation: (checkpoint) =>
            this.persistProviderOperation(context.tenantId, generation.id, checkpoint),
          signal: context.signal,
        })
      } catch (error) {
        if (error instanceof AivoStoryboardVideoProviderError || error instanceof AivoFactoryTourModuleError) {
          throw new JobExecutionError(error.code, error.code, error.retryable)
        }
        throw error
      }
      if (factoryOutput.truthLabel !== 'PROVIDER_GENERATED') {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      output = factoryOutput
      artifactKey = module.artifactKey
    }

    const written = await this.deps.objects.put({
      tenantId: context.tenantId,
      jobId: context.jobId,
      artifactKey,
      content: output.bytes,
      mimeType: output.mimeType,
    })
    await context.reportProgress(60)

    // Fail closed: never trust the bytes we think we wrote — re-read the object and verify sha256
    // + byte length before returning a result JobRunner could materialize into a ContentAsset.
    const expectedSha256 = createHash('sha256').update(output.bytes).digest('hex')
    const readBack = await this.deps.objects.get({ objectKey: written.objectKey, signal: context.signal })
    const readBackSha256 = createHash('sha256').update(readBack).digest('hex')
    if (readBackSha256 !== expectedSha256 || readBack.byteLength !== output.bytes.byteLength) {
      throw new JobExecutionError(
        'CONTENT_ASSET_OBJECT_INTEGRITY_FAILED',
        'CONTENT_ASSET_OBJECT_INTEGRITY_FAILED',
        true,
      )
    }

    const payload = fixedContentAssetJobResultSchema.parse(
      digitalOutput ? {
        generationRecordId: parsedInput.generationRecordId,
        generationType: 'DIGITAL_HUMAN',
        truthLabel: digitalOutput.truthLabel,
        objectKey: written.objectKey,
        storageProvider: written.storageProvider,
        mimeType: digitalOutput.mimeType,
        sha256: expectedSha256,
        byteSize: String(output.bytes.byteLength),
        filename: digitalOutput.filename,
        videoId: digitalOutput.videoId,
        executionBinding,
        provenance: digitalOutput.provenance,
      } : {
        generationRecordId: parsedInput.generationRecordId,
        generationType: request.generationType,
        truthLabel: factoryOutput!.truthLabel,
        objectKey: written.objectKey,
        mimeType: factoryOutput!.mimeType,
        sha256: expectedSha256,
        byteSize: String(output.bytes.byteLength),
        filename: factoryOutput!.filename,
        provenance: factoryOutput!.provenance,
        media: factoryOutput!.media,
      },
    )
    return { type: FIXED_CONTENT_ASSET_JOB_TYPE, payload }
  }

  private async persistProviderOperation(
    tenantId: string,
    generationRecordId: string,
    checkpoint: FixedGenerationProviderOperationCheckpoint,
  ): Promise<FixedGenerationProviderOperationCheckpoint> {
    return this.runTransaction(
      { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() },
      async (tx) => {
        const updated = await tx.generationRecord.updateMany({
          where: {
            tenantId,
            id: generationRecordId,
            status: 'RUNNING',
            providerOperationId: null,
          },
          data: {
            providerOperationId: checkpoint.operationId,
            providerRequestFingerprint: checkpoint.requestFingerprint,
            providerRequestKeyHash: checkpoint.requestKeyHash,
            providerProfileVersion: checkpoint.profileVersion,
          },
        })
        if (updated.count === 1) return checkpoint
        const existing = await tx.generationRecord.findFirst({
          where: { tenantId, id: generationRecordId, status: 'RUNNING' },
          select: {
            providerOperationId: true,
            providerRequestFingerprint: true,
            providerRequestKeyHash: true,
            providerProfileVersion: true,
          },
        })
        const recovered = existing ? parseOperationCheckpoint(existing) : null
        if (recovered && sameOperationCheckpoint(recovered, checkpoint)) return recovered
        throw new JobExecutionError(
          'CONTENT_ASSET_PROVIDER_OPERATION_CONFLICT',
          'CONTENT_ASSET_PROVIDER_OPERATION_CONFLICT',
          false,
        )
      },
    )
  }
}

function parseOperationCheckpoint(value: Readonly<{
  providerOperationId: string | null
  providerRequestFingerprint: string | null
  providerRequestKeyHash: string | null
  providerProfileVersion: string | null
}>): FixedGenerationProviderOperationCheckpoint | null {
  const fields = [
    value.providerOperationId,
    value.providerRequestFingerprint,
    value.providerRequestKeyHash,
    value.providerProfileVersion,
  ]
  if (fields.every((field) => field === null)) return null
  if (fields.some((field) => field === null)
    || !/^[a-f0-9]{64}$/u.test(value.providerRequestFingerprint!)
    || !/^[a-f0-9]{64}$/u.test(value.providerRequestKeyHash!)) {
    throw new JobExecutionError(
      'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
      'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
      false,
    )
  }
  return {
    operationId: value.providerOperationId!,
    requestFingerprint: value.providerRequestFingerprint!,
    requestKeyHash: value.providerRequestKeyHash!,
    profileVersion: value.providerProfileVersion!,
  }
}

function sameOperationCheckpoint(
  left: FixedGenerationProviderOperationCheckpoint,
  right: FixedGenerationProviderOperationCheckpoint,
): boolean {
  return left.operationId === right.operationId
    && left.requestFingerprint === right.requestFingerprint
    && left.requestKeyHash === right.requestKeyHash
    && left.profileVersion === right.profileVersion
}

function mapDigitalHumanGenerationError(error: unknown, jobId: string): Error {
  if (error instanceof HeyGenV3ProviderError && error.code === 'HEYGEN_SUBMISSION_UNKNOWN') {
    return new JobBlockedError(error.code, safeDigitalHumanIdentity(error.code, jobId, error.videoId))
  }
  if (error instanceof DigitalHumanLiveGenerationError) {
    if (error.code === 'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED') {
      return new JobBlockedError(error.code, safeDigitalHumanIdentity(error.code, jobId, error.videoId))
    }
    return new JobExecutionError(
      error.code,
      safeDigitalHumanIdentity(error.code, jobId, error.videoId),
      error.retryable,
    )
  }
  if (error instanceof DigitalHumanModuleConfigurationError) {
    return new JobExecutionError(error.code, error.code, false)
  }
  if (error instanceof HeyGenV3ProviderError) {
    return new JobExecutionError(
      error.code,
      safeDigitalHumanIdentity(error.code, jobId, error.videoId),
      error.retryable,
    )
  }
  return error instanceof Error ? error : new Error('DIGITAL_HUMAN_GENERATION_FAILED')
}

function safeDigitalHumanIdentity(code: string, jobId: string, videoId?: string): string {
  return `${code} job_id=${jobId}${videoId ? ` video_id=${videoId}` : ''}`
}
