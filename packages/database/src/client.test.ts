import { describe, expect, it, vi } from 'vitest'
import {
  configurePrismaClientForTesting,
  disconnectDatabase,
  probeDatabase,
  resetPrismaClientForTesting,
} from './client.js'

describe('database lifecycle helpers', () => {
  it('probes with a parameter-free SELECT 1', async () => {
    const client = { $queryRaw: vi.fn().mockResolvedValue([{ value: 1 }]) }
    await probeDatabase(client as never)
    expect(client.$queryRaw).toHaveBeenCalledOnce()
  })

  it('disconnects the supplied client', async () => {
    const client = { $disconnect: vi.fn().mockResolvedValue(undefined) }
    await disconnectDatabase(client as never)
    expect(client.$disconnect).toHaveBeenCalledOnce()
  })

  it('allows the database URL override only in the test environment', async () => {
    const previousAppEnv = process.env.APP_ENV
    process.env.APP_ENV = 'development'

    expect(() => configurePrismaClientForTesting('postgresql://example.invalid/aivoya')).toThrow(/APP_ENV=test/)

    if (previousAppEnv === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = previousAppEnv
    await resetPrismaClientForTesting()
  })
})
