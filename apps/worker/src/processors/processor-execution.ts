import { JobExecutionError } from './job-errors.js'

export async function executeProcessorWithTimeout<T>(
  processorPromise: Promise<T>,
  controller: AbortController,
  timeoutMs: number,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      const error = new JobExecutionError('JOB_TIMEOUT', `JOB_TIMEOUT after ${timeoutMs}ms`, true)
      controller.abort(error)
      reject(error)
    }, timeoutMs)
  })
  try {
    return await Promise.race([processorPromise, deadline])
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }
}
