import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ErrorReporter, ProcessErrorBoundary } from '@aivoya/observability'
import { shutdownWorker } from './worker-shutdown.js'

afterEach(() => {
  vi.useRealTimers()
})

function createTerminal(): ProcessErrorBoundary {
  return { handle: vi.fn(async () => undefined) }
}

describe('shutdownWorker', () => {
  it('keeps a normal exit when reporter flush rejects', async () => {
    const runtime = { stop: vi.fn(async () => undefined) }
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(async () => { throw new Error('flush failed') }),
    }
    const exit = vi.fn()

    await shutdownWorker(runtime, reporter, createTerminal(), exit)

    expect(exit).toHaveBeenCalledWith(0)
  })

  it('keeps a normal exit after a hung reporter reaches the two-second deadline', async () => {
    vi.useFakeTimers()
    const runtime = { stop: vi.fn(async () => undefined) }
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(() => new Promise<boolean>(() => undefined)),
    }
    const exit = vi.fn()

    const shutdown = shutdownWorker(runtime, reporter, createTerminal(), exit)
    await vi.advanceTimersByTimeAsync(2_000)
    await shutdown

    expect(reporter.flush).toHaveBeenCalledWith(2_000)
    expect(exit).toHaveBeenCalledWith(0)
  })
})
