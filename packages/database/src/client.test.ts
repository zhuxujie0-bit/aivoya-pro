import { describe, expect, it, vi } from 'vitest'
import { disconnectDatabase, probeDatabase } from './client.js'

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
})
