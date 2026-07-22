export type JobErrorClassification = {
  retryable: boolean
  code: string
  safeMessage: string
}

export class JobExecutionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message)
  }
}

export function classifyJobError(caught: unknown): JobErrorClassification {
  if (caught instanceof JobExecutionError) {
    return { retryable: caught.retryable, code: caught.code, safeMessage: caught.message.slice(0, 1_000) }
  }
  const value = caught as { status?: number; code?: string; message?: string }
  const retryable = value.status === 429 || (value.status !== undefined && value.status >= 500)
    || ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(value.code ?? '')
  return {
    retryable,
    code: retryable ? 'PROVIDER_TRANSIENT' : 'UNEXPECTED_JOB_ERROR',
    safeMessage: (value.message ?? 'Job execution failed').slice(0, 1_000),
  }
}
