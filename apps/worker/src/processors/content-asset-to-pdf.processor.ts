import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  contentAssetWorkflowJobInputSchema,
  contentAssetWorkflowJobResultSchema,
  type ContentAssetWorkflowJobResult,
} from '@aivoya/contracts'

import type {
  ContentAssetPipelineInput,
  ContentAssetPipelineResult,
  ContentAssetWorkflowPersistencePort,
} from '../content-assets/index.js'
import { JobExecutionError } from './job-errors.js'
import type { ProcessorContext } from './job-processor.js'

export interface ContentAssetWorkflowInputSourcePort {
  load(request: Readonly<{
    tenantId: string
    jobId: string
    generation: number
    attemptNumber: number
    workflowRunId: string
  }>): Promise<ContentAssetPipelineInput>
}

export interface ContentAssetPipelineRunnerPort {
  run(
    input: ContentAssetPipelineInput,
    options: Readonly<{ signal?: AbortSignal }>,
  ): Promise<ContentAssetPipelineResult>
}

export type ContentAssetWorkflowProcessorResult = Readonly<{
  type: typeof CONTENT_ASSET_WORKFLOW_JOB_TYPE
  payload: ContentAssetWorkflowJobResult
}>

export class ContentAssetToPdfProcessor {
  constructor(private readonly dependencies: Readonly<{
    source: ContentAssetWorkflowInputSourcePort
    pipeline: ContentAssetPipelineRunnerPort
    completion: Pick<ContentAssetWorkflowPersistencePort, 'buildSuccessResult'>
  }>) {}

  async execute(rawInput: unknown, context: ProcessorContext): Promise<ContentAssetWorkflowProcessorResult> {
    const parsed = contentAssetWorkflowJobInputSchema.safeParse(rawInput)
    if (!parsed.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)
    context.signal.throwIfAborted()
    await context.reportProgress(5)
    const input = await this.dependencies.source.load({
      tenantId: context.tenantId,
      jobId: context.jobId,
      generation: context.generation,
      attemptNumber: context.attemptNumber,
      workflowRunId: parsed.data.workflowRunId,
    })
    if (input.tenantId !== context.tenantId) {
      throw new JobExecutionError('CONTENT_ASSET_WORKFLOW_TENANT_MISMATCH', 'CONTENT_ASSET_WORKFLOW_TENANT_MISMATCH', false)
    }
    const result = await this.dependencies.pipeline.run(input, { signal: context.signal })
    if (result.status !== 'SUCCEEDED') {
      throw new JobExecutionError(result.errorCode, result.errorCode, result.retryable)
    }
    const builtResult = await this.dependencies.completion.buildSuccessResult({
      tenantId: context.tenantId,
      jobId: context.jobId,
      manifest: result.manifest,
    })
    // buildSuccessResult (packages/database) only knows about the checkpointed manifest artifacts —
    // the poster PNGs are written straight to object storage by the pipeline (see pipeline.ts's
    // comment on why they are not ContentAssetWorkflowArtifact rows), so they are folded into the
    // canonical result payload here, at the one place both halves are in scope, then validated
    // together against the same schema buildSuccessResult's own output already satisfies.
    const payload = contentAssetWorkflowJobResultSchema.parse({
      ...builtResult,
      posterArtifacts: result.posterArtifacts,
    })
    await context.reportProgress(95)
    return { type: CONTENT_ASSET_WORKFLOW_JOB_TYPE, payload }
  }
}
