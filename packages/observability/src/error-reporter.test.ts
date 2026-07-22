import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NoopErrorReporter,
  createErrorReporter,
  flushErrorReporter,
  type ErrorReporter,
} from './error-reporter.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('error reporting', () => {
  it('uses a zero-network noop reporter without a DSN', async () => {
    const importer = vi.fn()

    const reporter = await createErrorReporter(
      { dsn: undefined, environment: 'test', release: 'sha' },
      importer,
    )

    expect(reporter).toBeInstanceOf(NoopErrorReporter)
    expect(importer).not.toHaveBeenCalled()
  })

  it('noop flush resolves true', async () => {
    expect(await new NoopErrorReporter().flush(2_000)).toBe(true)
  })

  it('falls back to noop when the configured reporter import fails', async () => {
    const reporter = await createErrorReporter(
      { dsn: 'https://public@example.invalid/1', environment: 'test', release: 'sha' },
      vi.fn(async () => { throw new Error('import failed') }),
    )

    expect(reporter).toBeInstanceOf(NoopErrorReporter)
  })

  it('falls back to noop when the configured reporter initialization fails', async () => {
    const reporter = await createErrorReporter(
      { dsn: 'https://public@example.invalid/1', environment: 'test', release: 'sha' },
      vi.fn(async () => ({
        createSentryErrorReporter: () => { throw new Error('init failed') },
      })),
    )

    expect(reporter).toBeInstanceOf(NoopErrorReporter)
  })

  it('turns a rejected reporter flush into a false result', async () => {
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(async () => { throw new Error('flush failed') }),
    }

    await expect(flushErrorReporter(reporter, 2_000)).resolves.toBe(false)
  })

  it('stops waiting for a hung reporter flush after two seconds', async () => {
    vi.useFakeTimers()
    const reporter: ErrorReporter = {
      capture: vi.fn(),
      flush: vi.fn(() => new Promise<boolean>(() => undefined)),
    }

    const flushing = flushErrorReporter(reporter, 9_000)
    let settled = false
    void flushing.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    await expect(flushing).resolves.toBe(false)
    expect(reporter.flush).toHaveBeenCalledWith(2_000)
  })
})
