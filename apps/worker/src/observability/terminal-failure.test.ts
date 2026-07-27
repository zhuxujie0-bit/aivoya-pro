import { describe, expect, it, vi } from 'vitest'
import type { ErrorReporter } from '@aivoya/observability'
import { reportWorkerFailure } from './terminal-failure.js'

describe('reportWorkerFailure', () => {
  it('does not report an intermediate retry failure', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }

    reportWorkerFailure(reporter, new Error('retry'), {
      jobId: 'job-1',
      jobType: 'search',
      attempt: 1,
      maxAttempts: 3,
    })

    expect(reporter.capture).not.toHaveBeenCalled()
  })

  it('reports a terminal job failure', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const error = new Error('terminal')

    reportWorkerFailure(reporter, error, {
      jobId: 'job-1',
      jobType: 'search',
      attempt: 3,
      maxAttempts: 3,
    })

    expect(reporter.capture).toHaveBeenCalledWith(error, {
      jobId: 'job-1',
      jobType: 'search',
      attempt: 3,
      code: 'WORKER_TERMINAL_FAILURE',
    })
  })

  it('does not rethrow a terminal reporter failure', () => {
    const reporter: ErrorReporter = {
      capture: vi.fn(() => { throw new Error('reporter unavailable') }),
      flush: vi.fn(async () => true),
    }

    expect(() => reportWorkerFailure(reporter, new Error('terminal'), {
      jobId: 'job-1',
      jobType: 'search',
      attempt: 1,
      maxAttempts: 1,
    })).not.toThrow()
  })
})
