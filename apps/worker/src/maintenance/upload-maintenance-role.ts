import type { DependencyProbe } from '../runtime.js'

export interface UploadMaintenancePass {
  expireAndAbort(now: Date, limit: number): Promise<unknown>
}

export interface UploadMaintenanceRoleOptions {
  readonly maintenance: UploadMaintenancePass
  readonly intervalMs: number
  readonly batchSize: number
  readonly now?: () => Date
  readonly onError: (error: unknown) => Promise<void> | void
}

export function createUploadMaintenanceRole(
  options: UploadMaintenanceRoleOptions,
): DependencyProbe {
  if (!Number.isSafeInteger(options.intervalMs)
    || options.intervalMs < 1_000
    || options.intervalMs > 86_400_000) {
    throw new RangeError('Upload maintenance interval must be 1000..86400000 milliseconds')
  }
  if (!Number.isSafeInteger(options.batchSize)
    || options.batchSize < 1
    || options.batchSize > 1_000) {
    throw new RangeError('Upload maintenance batch size must be 1..1000')
  }

  let controller: AbortController | undefined
  let running: Promise<void> | undefined
  const now = options.now ?? (() => new Date())

  async function run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await options.maintenance.expireAndAbort(now(), options.batchSize)
      } catch (error) {
        try { await options.onError(error) } catch { /* best effort */ }
      }
      if (signal.aborted) return
      await abortableDelay(options.intervalMs, signal)
    }
  }

  return {
    async start() {
      if (running) return
      controller = new AbortController()
      running = run(controller.signal)
      await Promise.resolve()
    },
    async stop() {
      controller?.abort()
      try {
        await running
      } finally {
        running = undefined
        controller = undefined
      }
    },
  }
}

function abortableDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, delayMs)
    signal.addEventListener('abort', finish, { once: true })
  })
}
