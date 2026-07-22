import { describe, expect, it } from 'vitest'
import { HealthResponseSchema } from './health.js'

describe('HealthResponseSchema', () => {
  it('accepts a safe health response', () => {
    expect(HealthResponseSchema.parse({
      status: 'ok',
      dependencies: [{ name: 'postgresql', status: 'ok', latencyMs: 4 }],
    }).status).toBe('ok')
  })

  it('rejects addresses, credentials, and stack fields', () => {
    expect(() => HealthResponseSchema.parse({
      status: 'ok',
      databaseUrl: 'postgresql://secret',
    })).toThrow()
  })
})
