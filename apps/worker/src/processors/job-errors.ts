import { LlmProviderError, StorageProviderError } from '@aivoya/provider-sdk'

export type JobErrorClassification = {
  retryable: boolean
  code: string
  safeMessage: string
  blocked?: true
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

export class JobBlockedError extends JobExecutionError {
  readonly blocked = true

  constructor(code: string, safeMessage: string) {
    super(code, safeMessage, false)
    this.name = 'JobBlockedError'
  }
}

export function classifyJobError(caught: unknown): JobErrorClassification {
  if (caught instanceof JobBlockedError) {
    return {
      retryable: false,
      blocked: true,
      code: caught.code,
      safeMessage: caught.message.slice(0, 1_000),
    }
  }
  if (caught instanceof JobExecutionError) {
    return { retryable: caught.retryable, code: caught.code, safeMessage: caught.message.slice(0, 1_000) }
  }
  if (caught instanceof LlmProviderError || caught instanceof StorageProviderError) {
    return {
      retryable: caught.retryable,
      code: caught.code,
      safeMessage: caught.message.slice(0, 1_000),
    }
  }
  const value = typeof caught === 'object' && caught !== null
    ? caught as { status?: number; code?: string }
    : {}
  const retryable = value.status === 429 || (value.status !== undefined && value.status >= 500)
    || ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(value.code ?? '')
  return {
    retryable,
    code: retryable ? 'PROVIDER_TRANSIENT' : 'UNEXPECTED_JOB_ERROR',
    safeMessage: 'Job execution failed',
  }
}
