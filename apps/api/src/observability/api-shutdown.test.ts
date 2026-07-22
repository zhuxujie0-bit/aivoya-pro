import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ErrorReporter, ProcessErrorBoundary } from '@aivoya/observability'
import { shutdownApi } from './api-shutdown.js'

afterEach(() => {
  vi.useRealTimers()
})

function createTerminal(): ProcessErrorBoundary {
  return { handle: vi.fn(async () => undefined) }
}

describe('shutdownApi', () => {
  it('keeps a normal exit when reporter flush rejects', async () => {
    const app = { close: vi.fn(async () => undefined) }
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(async () => { throw new Error('flush failed') }),
    }
    const exit = vi.fn()

    await shutdownApi(app, reporter, createTerminal(), exit)

    expect(exit).toHaveBeenCalledWith(0)
  })

  it('keeps a normal exit after a hung reporter reaches the two-second deadline', async () => {
    vi.useFakeTimers()
    const app = { close: vi.fn(async () => undefined) }
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(() => new Promise<boolean>(() => undefined)),
    }
    const exit = vi.fn()

    const shutdown = shutdownApi(app, reporter, createTerminal(), exit)
    await vi.advanceTimersByTimeAsync(2_000)
    await shutdown

    expect(reporter.flush).toHaveBeenCalledWith(2_000)
    expect(exit).toHaveBeenCalledWith(0)
  })
})
