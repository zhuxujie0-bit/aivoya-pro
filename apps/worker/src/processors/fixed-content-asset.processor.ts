import { createHash, randomUUID } from 'node:crypto'

import { FIXED_CONTENT_ASSET_JOB_TYPE, fixedContentAssetJobInputSchema } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'

import {
  FixedGenerationSnapshotError,
  parseFixedGenerationRequestSnapshot,
  type FixedContentAssetObjectStorePort,
} from '../content-assets/fixed/index.js'
import { getFixedContentAssetModule } from '../content-assets/modules/index.js'
import { JobExecutionError } from './job-errors.js'
import type { FixedContentAssetJobProcessorResult, JobProcessor, ProcessorContext } from './job-processor.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

type TransactionRunner = typeof withTenantTransaction

export type FixedContentAssetProcessorDependencies = Readonly<{
  objects: FixedContentAssetObjectStorePort
  /** Injectable for unit tests (mirrors TextGenerationProcessorDependencies.runTransaction); defaults to the real withTenantTransaction. */
  runTransaction?: TransactionRunner
}>

/**
 * Processor for content.asset.fixed-generation.v1 (FACTORY_TOUR / DIGITAL_HUMAN). Never calls a
 * paid provider: each module replays deterministic committed bytes labelled OFFLINE_FIXTURE —
 * FACTORY_TOUR its placeholder fixture, DIGITAL_HUMAN the accepted build-v2 cut (see
 * apps/worker/src/content-assets/modules/). After writing the bytes to object storage, this reads
 * them back and verifies sha256 +
 * byte length before returning, so a corrupted/partial write fails the job instead of producing a
 * result JobRunner would go on to materialize as a ContentAsset.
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
        select: { id: true, requestSnapshot: true },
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

    // Registry dispatch instead of an if/generationType-branch: the module itself declares its own
    // artifactKey and generation behavior (still a static fixture today — see the FACTORY_TOUR/
    // DIGITAL_HUMAN modules under content-assets/modules/), so this processor never has to guess.
    const module = getFixedContentAssetModule(request.generationType)
    const output = await module.generate({
      tenantId: context.tenantId,
      productId: request.productId,
      signal: context.signal,
    })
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
      },
    }
  }
}
