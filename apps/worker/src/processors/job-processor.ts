import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  FIXED_CONTENT_ASSET_JOB_TYPE,
  type ContentAssetWorkflowJobResult,
  type FixedContentAssetJobResult,
} from '@aivoya/contracts'
import type { ProductEvidenceProcessorResult } from './product-evidence.processor.js'

export type ProcessorContext = Readonly<{
  tenantId: string
  jobId: string
  generation: number
  attemptNumber: number
  maxAttempts: number
  signal: AbortSignal
  /**
   * `checkpoint`, when passed, is recorded on the `job.progress` system event alongside the
   * progress number (see JobRunner.progress()) — NOT written into `background_jobs.result`, whose
   * shape is validated end-to-end against each job type's full result schema. It exists so a job
   * that stalls mid-execution still leaves machine-readable evidence of the last stage it reached.
   * Optional and unused by most processors.
   */
  reportProgress(progress: number, checkpoint?: Record<string, unknown>): Promise<void>
}>

export type EchoJobProcessorResult = Readonly<{
  type: 'system.test.echo.v1'
  payload: Readonly<{
    echoed: string
    completedAt: string
  }>
}>

export type ProductParseJobProcessorResult = Readonly<{
  type: 'product.parse.v1'
  payload: Readonly<{
    productId: string
    productFileId: string
    knowledgeVersionCount: number
    providerProvenance?: Readonly<{
      providerKey: string
      model: string
      adapterVersion: string
    }>
    visionProvenance?: Readonly<{
      providerKey: string
      model: string
      profileVersion: string
      adapterVersion: string
    }>
  }>
  decisionTrace?: readonly Readonly<{
    kind: 'TOLERANCE_EVIDENCE_CONFIRMATION'
    field: string
    appliedMemoryIds: readonly string[]
    evidenceSegmentIds: readonly string[]
    outcome: 'CONFIRMED' | 'UNCONFIRMED'
  }>[]
}>

export type TextGenerationJobProcessorResult = Readonly<{
  type: 'content.generate-text.v1'
  payload: Readonly<{
    assetId: string
    assetVersionNumber: number
    generationRecordId: string
  }>
}>

export type BuyerDiscoveryJobProcessorResult = Readonly<{
  type: 'buyer.discovery.v1'
  payload: Readonly<{
    discoveryRunId: string
    candidateCount: number
  }>
}>

export type ContentAssetWorkflowJobProcessorResult = Readonly<{
  type: typeof CONTENT_ASSET_WORKFLOW_JOB_TYPE
  payload: ContentAssetWorkflowJobResult
}>

export type FixedContentAssetJobProcessorResult = Readonly<{
  type: typeof FIXED_CONTENT_ASSET_JOB_TYPE
  payload: FixedContentAssetJobResult
}>

export type JobProcessorResult = EchoJobProcessorResult | ProductParseJobProcessorResult | ProductEvidenceProcessorResult | TextGenerationJobProcessorResult | BuyerDiscoveryJobProcessorResult | ContentAssetWorkflowJobProcessorResult | FixedContentAssetJobProcessorResult

export interface JobProcessor {
  execute(input: unknown, context: ProcessorContext): Promise<JobProcessorResult>
}
