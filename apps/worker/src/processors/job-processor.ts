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
}>

export type JobProcessorResult = EchoJobProcessorResult | ProductParseJobProcessorResult

export interface JobProcessor {
  execute(input: unknown, context: ProcessorContext): Promise<JobProcessorResult>
}
