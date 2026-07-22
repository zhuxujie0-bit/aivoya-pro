import { describe, expect, it, vi } from 'vitest'
import { runWorkerStartupBoundary } from './startup-boundary.js'

describe('Worker startup boundary', () => {
  it('captures resource construction failures and absorbs a failing reporter', async () => {
    const failure = new Error('redis construction failed')
    const report = vi.fn(async () => { throw new Error('report failed') })

    await expect(runWorkerStartupBoundary(
      async () => { throw failure },
      report,
    )).resolves.toBeUndefined()
    expect(report).toHaveBeenCalledWith(failure)
  })
})
