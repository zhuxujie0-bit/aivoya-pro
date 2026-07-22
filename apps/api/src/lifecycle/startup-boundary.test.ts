import { describe, expect, it, vi } from 'vitest'
import { loadApiMainConfig, runApiStartupBoundary } from './startup-boundary.js'

describe('API startup boundary', () => {
  it('captures startup construction failures and absorbs a failing reporter', async () => {
    const failure = new Error('resource construction failed')
    const report = vi.fn(async () => { throw new Error('report failed') })

    await expect(runApiStartupBoundary(
      async () => { throw failure },
      report,
    )).resolves.toBeUndefined()
    expect(report).toHaveBeenCalledWith(failure)
  })

  it('preserves the stable production development-login error', () => {
    expect(() => loadApiMainConfig({
      APP_ENV: 'production',
      DEV_LOGIN_ENABLED: 'true',
    })).toThrow('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
  })
})
