import { describe, expect, it, vi } from 'vitest'
import { HealthService } from './health.service.js'

const healthy = (name: string) => ({
  name,
  requiredForApi: false,
  check: vi.fn().mockResolvedValue(undefined),
})
const failed = (name: string) => ({
  name,
  requiredForApi: false,
  check: vi.fn().mockRejectedValue(new Error('secret-host')),
})

describe('HealthService', () => {
  it('keeps live independent from dependencies', () => {
    expect(new HealthService([]).live()).toEqual({ status: 'ok' })
  })

  it('fails ready when PostgreSQL fails without exposing the error', async () => {
    const result = await new HealthService([
      { ...failed('postgresql'), requiredForApi: true },
      healthy('redis'),
    ]).ready()

    expect(result.status).toBe('unavailable')
    expect(JSON.stringify(result)).not.toContain('secret-host')
  })

  it('reports an optional Redis failure as degraded', async () => {
    const result = await new HealthService([
      { ...healthy('postgresql'), requiredForApi: true },
      failed('redis'),
    ]).ready()

    expect(result.status).toBe('degraded')
  })

  it('bounds a dependency that never settles and does not expose its error', async () => {
    vi.useFakeTimers()
    try {
      const resultPromise = new HealthService([{
        name: 'postgresql',
        requiredForApi: true,
        check: vi.fn(() => new Promise<void>(() => undefined)),
      }]).ready()

      await vi.advanceTimersByTimeAsync(750)
      const result = await resultPromise

      expect(result).toEqual({
        status: 'unavailable',
        dependencies: [{ name: 'postgresql', status: 'unavailable', latencyMs: 750 }],
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
