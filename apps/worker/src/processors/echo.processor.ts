import { echoJobInputSchema } from '@aivoya/contracts'
import { JobExecutionError } from './job-errors.js'
import type { JobProcessor, ProcessorContext } from './job-processor.js'

export type { JobProcessor, ProcessorContext } from './job-processor.js'

export class EchoProcessor implements JobProcessor {
  async execute(rawInput: unknown, context: ProcessorContext) {
    const parsed = echoJobInputSchema.safeParse(rawInput)
    if (!parsed.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)
    context.signal.throwIfAborted()
    await context.reportProgress(50)
    context.signal.throwIfAborted()
    return {
      type: 'system.test.echo.v1' as const,
      payload: { echoed: parsed.data.text, completedAt: new Date().toISOString() },
    }
  }
}
