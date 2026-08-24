import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  type ContentAssetWorkflowJobResult,
} from '@aivoya/contracts'

export type ProcessorContext = Readonly<{
  tenantId: string
  jobId: string
  generation: number
  attemptNumber: number
  maxAttempts: number
  signal: AbortSignal
  reportProgress(progress: number): Promise<void>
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

export type JobProcessorResult = EchoJobProcessorResult | ProductParseJobProcessorResult | TextGenerationJobProcessorResult | BuyerDiscoveryJobProcessorResult | ContentAssetWorkflowJobProcessorResult

export interface JobProcessor {
  execute(input: unknown, context: ProcessorContext): Promise<JobProcessorResult>
}
