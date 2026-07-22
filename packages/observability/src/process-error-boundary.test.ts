import { describe, expect, it, vi } from 'vitest'
import type { ErrorReporter } from './error-reporter.js'
import { createProcessErrorBoundary } from './process-error-boundary.js'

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
})
