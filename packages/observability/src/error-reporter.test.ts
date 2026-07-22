import { describe, expect, it, vi } from 'vitest'
import { NoopErrorReporter, createErrorReporter } from './error-reporter.js'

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
})
