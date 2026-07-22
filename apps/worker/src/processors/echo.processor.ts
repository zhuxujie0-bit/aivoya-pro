import { echoJobInputSchema } from '@aivoya/contracts'
import { JobExecutionError } from './job-errors.js'

export type ProcessorContext = {
  signal: AbortSignal
  reportProgress(progress: number): Promise<void>
}

export interface JobProcessor {
  execute(input: unknown, context: ProcessorContext): Promise<{ echoed: string; completedAt: string }>
}

export class EchoProcessor implements JobProcessor {
  async execute(rawInput: unknown, context: ProcessorContext) {
    const parsed = echoJobInputSchema.safeParse(rawInput)
    if (!parsed.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)
    context.signal.throwIfAborted()
    await context.reportProgress(50)
    context.signal.throwIfAborted()
    return { echoed: parsed.data.text, completedAt: new Date().toISOString() }
  }
}
