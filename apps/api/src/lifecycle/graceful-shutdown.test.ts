import { describe, expect, it, vi } from 'vitest'
import {
  createApiShutdown,
  createApiShutdownOptions,
  createApiShutdownSignalListener,
} from './graceful-shutdown.js'

describe('createApiShutdown', () => {
  it('closes API resources in dependency-safe order', async () => {
    const calls: string[] = []
    const forceExit = vi.fn()
    const shutdown = createApiShutdown(createApiShutdownOptions({
      httpServer: { close: () => { calls.push('stopAccepting') } },
      sseConnections: {
        broadcastShutdown: async () => { calls.push('broadcastShutdown') },
        closeAll: async () => { calls.push('closeSse') },
      },
      application: { close: async () => { calls.push('closeDatabase') } },
      reporter: {
        capture: vi.fn(),
        flush: async () => { calls.push('flushErrors'); return true },
      },
      forceExit,
    }))

    await shutdown()

    expect(calls).toEqual([
      'stopAccepting',
      'broadcastShutdown',
      'closeSse',
      'closeDatabase',
      'flushErrors',
    ])
    expect(forceExit).not.toHaveBeenCalled()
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

  it('continues all steps when failure logging itself throws', async () => {
    const calls: string[] = []
    const shutdown = createApiShutdown({
      stopAccepting: async () => { throw new Error('stop failed') },
      broadcastShutdown: async () => { calls.push('broadcastShutdown') },
      closeSse: async () => { calls.push('closeSse') },
      closeDatabase: async () => { calls.push('closeDatabase') },
      flushErrors: async () => { calls.push('flushErrors') },
      logFailure: () => { throw new Error('logger failed') },
      forceExit: vi.fn(),
    })

    await shutdown()

    expect(calls).toEqual(['broadcastShutdown', 'closeSse', 'closeDatabase', 'flushErrors'])
  })

  it('attaches a rejection handler to signal-triggered shutdown', () => {
    const caught = vi.fn()
    const shutdown = vi.fn(() => ({ catch: caught }) as unknown as Promise<void>)

    createApiShutdownSignalListener(shutdown)()

    expect(caught).toHaveBeenCalledOnce()
  })
})
