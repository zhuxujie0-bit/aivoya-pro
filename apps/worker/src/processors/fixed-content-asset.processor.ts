import { createHash, randomUUID } from 'node:crypto'

import { FIXED_CONTENT_ASSET_JOB_TYPE, fixedContentAssetJobInputSchema } from '@aivoya/contracts'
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
  type FixedGenerationProviderOperationCheckpoint,
} from '../content-assets/modules/index.js'
import { JobExecutionError } from './job-errors.js'
import type { FixedContentAssetJobProcessorResult, JobProcessor, ProcessorContext } from './job-processor.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

type TransactionRunner = typeof withTenantTransaction

export type FixedContentAssetProcessorDependencies = Readonly<{
  objects: FixedContentAssetObjectStorePort
  moduleFor?: (generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN') => ContentAssetFixedModule
  /** Injectable for unit tests (mirrors TextGenerationProcessorDependencies.runTransaction); defaults to the real withTenantTransaction. */
  runTransaction?: TransactionRunner
}>

/**
 * Processor for content.asset.fixed-generation.v1 (FACTORY_TOUR / DIGITAL_HUMAN). Module dispatch
 * is explicit: production FACTORY_TOUR uses the injected live Aivo module, while DIGITAL_HUMAN
 * keeps replaying the accepted build-v2 cut. After writing the bytes to object storage, this reads
 * them back and verifies sha256 +
 * byte length before returning, so a corrupted/partial write fails the job instead of producing a
 * result JobRunner would go on to materialize as a ContentAsset.
 */
export class FixedContentAssetProcessor implements JobProcessor {
  private readonly runTransaction: TransactionRunner
  private readonly moduleFor: NonNullable<FixedContentAssetProcessorDependencies['moduleFor']>

  constructor(private readonly deps: FixedContentAssetProcessorDependencies) {
    this.runTransaction = deps.runTransaction ?? withTenantTransaction
    this.moduleFor = deps.moduleFor ?? getFixedContentAssetModule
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

    let orderedFiles: readonly Readonly<{ id: string; objectKey: string; mimeType: string; sha256: string }>[] = []
    let operationCheckpoint: FixedGenerationProviderOperationCheckpoint | null = null
    if (request.generationType === 'FACTORY_TOUR') {
      if (!(generation.startedAt instanceof Date) || Number.isNaN(generation.startedAt.getTime())) {
        throw new JobExecutionError(
          'CONTENT_ASSET_GENERATION_STATE_INVALID',
          'CONTENT_ASSET_GENERATION_STATE_INVALID',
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
      orderedFiles = request.sourceFileIds.map((fileId) => fileById.get(fileId)!)
      operationCheckpoint = parseOperationCheckpoint(generation)
      if (request.truthLabel !== 'PROVIDER_GENERATED'
        || generation.providerKey !== 'aivo-public-api'
        || generation.model !== 'factory-tour-aivo-storyboard/1') {
        throw new JobExecutionError(
          'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
          'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
          false,
        )
      }
    }

    const module = this.moduleFor(request.generationType)
    let output
    try {
      output = await module.generate({
        tenantId: context.tenantId,
        productId: request.productId,
        jobId: context.jobId,
        generationRecordId: generation.id,
        sourceSigningDate: generation.startedAt ?? new Date(0),
        sourceFiles: orderedFiles,
        operationCheckpoint,
        persistProviderOperation: (checkpoint) => request.generationType === 'FACTORY_TOUR'
          ? this.persistProviderOperation(context.tenantId, generation.id, checkpoint)
          : Promise.reject(new JobExecutionError(
            'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
            'CONTENT_ASSET_PROVIDER_OPERATION_INVALID',
            false,
          )),
        signal: context.signal,
      })
    } catch (error) {
      if (error instanceof AivoStoryboardVideoProviderError || error instanceof AivoFactoryTourModuleError) {
        throw new JobExecutionError(error.code, error.code, error.retryable)
      }
      throw error
    }
    if (output.truthLabel !== request.truthLabel
      || (request.generationType === 'FACTORY_TOUR') !== (output.provenance !== undefined)
      || (request.generationType === 'FACTORY_TOUR') !== (output.media !== undefined)) {
      throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
    }
    const artifactKey = module.artifactKey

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

    return {
      type: FIXED_CONTENT_ASSET_JOB_TYPE,
      payload: {
        generationRecordId: parsedInput.generationRecordId,
        generationType: request.generationType,
        truthLabel: output.truthLabel,
        objectKey: written.objectKey,
        mimeType: output.mimeType,
        sha256: expectedSha256,
        byteSize: String(output.bytes.byteLength),
        filename: output.filename,
        ...(output.provenance ? { provenance: output.provenance } : {}),
        ...(output.media ? { media: output.media } : {}),
      },
    }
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
