import { buyerDiscoveryJobInputSchema, buyerDiscoveryJobResultSchema } from '@aivoya/contracts'

import { JobExecutionError } from './job-errors.js'
import type { BuyerDiscoveryJobProcessorResult, JobProcessor, ProcessorContext } from './job-processor.js'

export interface BuyerDiscoveryExecution {
  run(input: Readonly<{
    discoveryRequestId: string
    tenantId: string
    jobId: string
    signal: AbortSignal
  }>): Promise<
    | Readonly<{ state: 'COMPLETED'; discoveryRunId: string; candidateCount: number }>
    | Readonly<{ state: 'PENDING' }>
  >
}

export class BuyerDiscoveryProcessor implements JobProcessor {
  constructor(private readonly dependencies: Readonly<{ execution: BuyerDiscoveryExecution }>) {}

  async execute(rawInput: unknown, context: ProcessorContext): Promise<BuyerDiscoveryJobProcessorResult> {
    const parsed = buyerDiscoveryJobInputSchema.safeParse(rawInput)
    if (!parsed.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)
    context.signal.throwIfAborted()
    await context.reportProgress(5)
    const result = await this.dependencies.execution.run({
      discoveryRequestId: parsed.data.discoveryRequestId,
      tenantId: context.tenantId,
      jobId: context.jobId,
      signal: context.signal,
    })
    context.signal.throwIfAborted()
    if (result.state === 'PENDING') {
      throw new JobExecutionError('DISCOVERY_PROVIDER_PENDING', 'DISCOVERY_PROVIDER_PENDING', true)
    }
    const completed = buyerDiscoveryJobResultSchema.safeParse({
      discoveryRunId: result.discoveryRunId,
      candidateCount: result.candidateCount,
    })
    if (!completed.success) {
      throw new JobExecutionError('DISCOVERY_EXECUTION_RESULT_INVALID', 'DISCOVERY_EXECUTION_RESULT_INVALID', false)
    }
    await context.reportProgress(95)
    return { type: 'buyer.discovery.v1', payload: completed.data }
  }
}
