import { describe, expect, it, vi } from 'vitest'
import { createApiShutdown } from './graceful-shutdown.js'

describe('createApiShutdown', () => {
  it('closes API resources in dependency-safe order', async () => {
    const calls: string[] = []
    const shutdown = createApiShutdown({
      stopAccepting: async () => { calls.push('stopAccepting') },
      broadcastShutdown: async () => { calls.push('broadcastShutdown') },
      closeSse: async () => { calls.push('closeSse') },
      closeDatabase: async () => { calls.push('closeDatabase') },
      flushErrors: async () => { calls.push('flushErrors') },
      logFailure: vi.fn(),
      forceExit: vi.fn(),
    })

    await shutdown()

    expect(calls).toEqual([
      'stopAccepting',
      'broadcastShutdown',
      'closeSse',
      'closeDatabase',
      'flushErrors',
    ])
  })

  it('forces exit when shutdown is requested twice', async () => {
    let release!: () => void
    const stopped = new Promise<void>((resolve) => { release = resolve })
    const forceExit = vi.fn()
    const shutdown = createApiShutdown({
      stopAccepting: () => stopped,
      broadcastShutdown: async () => undefined,
      closeSse: async () => undefined,
      closeDatabase: async () => undefined,
      flushErrors: async () => undefined,
      logFailure: vi.fn(),
      forceExit,
    })

    const first = shutdown()
    await shutdown()
    expect(forceExit).toHaveBeenCalledWith(1)
    release()
    await first
  })
})
