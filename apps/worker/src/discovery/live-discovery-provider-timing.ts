export interface LiveDiscoveryTimerScheduler {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>
  clearTimeout(handle: ReturnType<typeof setTimeout>): void
}

export async function executeWithProviderTimeout<T>(input: Readonly<{
  signal?: AbortSignal
  timeoutMs: number
  scheduler?: LiveDiscoveryTimerScheduler
  timeoutError(): Error
  operation(signal: AbortSignal): Promise<T>
}>): Promise<T> {
  if (input.signal?.aborted) throw sanitizedAbortError()

  const scheduler = input.scheduler ?? defaultScheduler
  const controller = new AbortController()
  let localTimeoutFired = false
  let localTimeoutError: Error | undefined
  let callerAborted = false
  let rejectCancellation!: (reason?: unknown) => void
  const cancellation = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject
  })
  const abortFromCaller = () => {
    callerAborted = true
    rejectCancellation(sanitizedAbortError())
    controller.abort()
  }

  input.signal?.addEventListener('abort', abortFromCaller, { once: true })
  const timeout = scheduler.setTimeout(() => {
    localTimeoutFired = true
    localTimeoutError = input.timeoutError()
    rejectCancellation(localTimeoutError)
    controller.abort()
  }, input.timeoutMs)

  try {
    const result = await Promise.race([input.operation(controller.signal), cancellation])

    if (callerAborted) throw sanitizedAbortError()
    if (localTimeoutFired) throw localTimeoutError
    return result
  } catch (error) {
    if (callerAborted) throw sanitizedAbortError()
    if (localTimeoutFired) throw localTimeoutError
    throw error
  } finally {
    scheduler.clearTimeout(timeout)
    input.signal?.removeEventListener('abort', abortFromCaller)
  }
}

export async function waitForProviderPoll(input: Readonly<{
  signal?: AbortSignal
  delayMs: number
  scheduler?: LiveDiscoveryTimerScheduler
}>): Promise<void> {
  if (input.signal?.aborted) throw sanitizedAbortError()

  const scheduler = input.scheduler ?? defaultScheduler

  await new Promise<void>((resolve, reject) => {
    const abortFromCaller = () => {
      cleanup()
      reject(sanitizedAbortError())
    }
    const timeout = scheduler.setTimeout(() => {
      cleanup()
      resolve()
    }, input.delayMs)
    const cleanup = () => {
      scheduler.clearTimeout(timeout)
      input.signal?.removeEventListener('abort', abortFromCaller)
    }

    input.signal?.addEventListener('abort', abortFromCaller, { once: true })
  })
}

const defaultScheduler: LiveDiscoveryTimerScheduler = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle),
}

function sanitizedAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError')
}
