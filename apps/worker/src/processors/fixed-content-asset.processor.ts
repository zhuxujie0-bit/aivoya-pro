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
import { getFixedContentAssetModule } from '../content-assets/modules/index.js'
import type { ContentAssetFixedModule } from '../content-assets/modules/types.js'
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
  digitalHuman?: Readonly<{
    module: ContentAssetFixedModule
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
 * Modular processor for FACTORY_TOUR and DIGITAL_HUMAN. FACTORY_TOUR retains its local fixture;
 * DIGITAL_HUMAN is injected as the configured live runtime and has no local output fallback.
 * Both paths write to object storage, read back, and verify sha256 + byte length before returning a
 * result JobRunner can materialize as a canonical ContentAsset.
 */
export class FixedContentAssetProcessor implements JobProcessor {
  private readonly runTransaction: TransactionRunner

  constructor(private readonly deps: FixedContentAssetProcessorDependencies) {
    this.runTransaction = deps.runTransaction ?? withTenantTransaction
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

    let module: ContentAssetFixedModule
    let output
    let artifactKey: string
    if (request.generationType === 'DIGITAL_HUMAN') {
      if (!this.deps.digitalHuman) {
        throw new JobExecutionError('DIGITAL_HUMAN_CONFIG_MISSING', 'DIGITAL_HUMAN_CONFIG_MISSING', false)
      }
      module = this.deps.digitalHuman.module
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
        output = await module.generate({
          ...commonGenerationInput,
          ...(resume === null ? {} : { resume }),
        })
      } catch (error) {
        throw mapDigitalHumanGenerationError(error, context.jobId)
      }
      if (output.truthLabel !== 'PROVIDER_GENERATED') {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      if (!/^[A-Za-z0-9_-]{1,256}$/u.test(output.videoId)) {
        throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
      }
      artifactKey = `${module.artifactKey}/${generation.id}/generation-${context.generation}/${output.videoId}.mp4`
    } else {
      module = getFixedContentAssetModule(request.generationType)
      output = await module.generate(commonGenerationInput)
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
      output.truthLabel === 'PROVIDER_GENERATED' ? {
        generationRecordId: parsedInput.generationRecordId,
        generationType: 'DIGITAL_HUMAN',
        truthLabel: output.truthLabel,
        objectKey: written.objectKey,
        storageProvider: written.storageProvider,
        mimeType: output.mimeType,
        sha256: expectedSha256,
        byteSize: String(output.bytes.byteLength),
        filename: output.filename,
        videoId: output.videoId,
        executionBinding,
        provenance: output.provenance,
      } : {
        generationRecordId: parsedInput.generationRecordId,
        generationType: request.generationType,
        truthLabel: output.truthLabel,
        objectKey: written.objectKey,
        mimeType: output.mimeType,
        sha256: expectedSha256,
        byteSize: String(output.bytes.byteLength),
        filename: output.filename,
      },
    )
    return { type: FIXED_CONTENT_ASSET_JOB_TYPE, payload }
  }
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
