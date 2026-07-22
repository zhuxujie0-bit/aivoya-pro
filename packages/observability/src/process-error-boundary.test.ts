import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ErrorReporter } from './error-reporter.js'
import { createProcessErrorBoundary } from './process-error-boundary.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('process error boundary', () => {
  it('captures an uncaught failure, flushes for two seconds, and exits non-zero', async () => {
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(async () => true),
    }
    const exit = vi.fn()
    const boundary = createProcessErrorBoundary(reporter, {
      exit,
      context: () => ({ code: 'PROCESS_UNCAUGHT', requestId: 'req-1' }),
    })
    const error = new Error('boom')

    await boundary.handle(error)

    expect(reporter.capture).toHaveBeenCalledWith(error, {
      code: 'PROCESS_UNCAUGHT',
      requestId: 'req-1',
    })
    expect(reporter.flush).toHaveBeenCalledWith(2_000)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('handles only the first terminal failure', async () => {
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(async () => true),
    }
    const boundary = createProcessErrorBoundary(reporter, { exit: vi.fn() })

    await Promise.all([boundary.handle(new Error('first')), boundary.handle(new Error('second'))])

    expect(reporter.capture).toHaveBeenCalledTimes(1)
    expect(reporter.flush).toHaveBeenCalledTimes(1)
  })

  it('does not reject or recurse when terminal capture and flush both fail', async () => {
    const reporter: ErrorReporter = {
      capture: vi.fn(() => { throw new Error('capture failed') }),
      flush: vi.fn(async () => { throw new Error('flush failed') }),
    }
    const exit = vi.fn()
    const boundary = createProcessErrorBoundary(reporter, { exit })

    await expect(boundary.handle(new Error('terminal'))).resolves.toBeUndefined()

    expect(reporter.capture).toHaveBeenCalledTimes(1)
    expect(reporter.flush).toHaveBeenCalledTimes(1)
    expect(exit).toHaveBeenCalledOnce()
  })

  it('exits after two seconds when terminal flush hangs', async () => {
    vi.useFakeTimers()
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(() => new Promise<boolean>(() => undefined)),
    }
    const exit = vi.fn()
    const boundary = createProcessErrorBoundary(reporter, { exit })

    const handling = boundary.handle(new Error('terminal'))
    await vi.advanceTimersByTimeAsync(2_000)
    await handling

    expect(exit).toHaveBeenCalledWith(1)
  })
})
