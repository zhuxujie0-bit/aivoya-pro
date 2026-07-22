import { describe, expect, it, vi } from 'vitest'
import { createWorkerShutdown } from './graceful-shutdown.js'

describe('createWorkerShutdown', () => {
  it('drains Worker resources in dependency-safe order', async () => {
    const calls: string[] = []
    const shutdown = createWorkerShutdown({
      pauseWorker: async () => { calls.push('pauseWorker') },
      stopDispatcher: async () => { calls.push('stopDispatcher') },
      stopReconciler: async () => { calls.push('stopReconciler') },
      drainWorker: async (timeoutMs) => { calls.push(`drainWorker:${timeoutMs}`); return true },
      closeConnections: async () => { calls.push('closeConnections') },
      flushErrors: async (timeoutMs) => { calls.push(`flushErrors:${timeoutMs}`) },
      logFailure: vi.fn(),
      forceExit: vi.fn(),
    })

    await shutdown()

    expect(calls).toEqual([
      'pauseWorker',
      'stopDispatcher',
      'stopReconciler',
      'drainWorker:30000',
      'closeConnections',
      'flushErrors:2000',
    ])
  })

  it('continues closing remaining resources when a step fails', async () => {
    const calls: string[] = []
    const logFailure = vi.fn()
    const shutdown = createWorkerShutdown({
      pauseWorker: async () => { throw new Error('pause failed') },
      stopDispatcher: async () => { calls.push('stopDispatcher') },
      stopReconciler: async () => { calls.push('stopReconciler') },
      drainWorker: async () => true,
      closeConnections: async () => { calls.push('closeConnections') },
      flushErrors: async () => undefined,
      logFailure,
      forceExit: vi.fn(),
    })

    await shutdown()

    expect(logFailure).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['stopDispatcher', 'stopReconciler', 'closeConnections'])
  })
})
