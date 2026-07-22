import { describe, expect, it, vi } from 'vitest'
import {
  createWorkerShutdown,
  createWorkerShutdownOptions,
  createWorkerShutdownSignalListener,
} from './graceful-shutdown.js'

describe('createWorkerShutdown', () => {
  it('drains Worker resources in dependency-safe order', async () => {
    const calls: string[] = []
    const forceExit = vi.fn()
    const shutdown = createWorkerShutdown(createWorkerShutdownOptions({
      processor: {
        pause: async () => { calls.push('pauseWorker') },
        drain: async (timeoutMs) => { calls.push(`drainWorker:${timeoutMs}`); return true },
      },
      dispatcher: { stop: async () => { calls.push('stopDispatcher') } },
      reconciler: { stop: async () => { calls.push('stopReconciler') } },
      connections: { stop: async () => { calls.push('closeConnections') } },
      reporter: {
        capture: vi.fn(),
        flush: async (timeoutMs) => { calls.push(`flushErrors:${timeoutMs}`); return true },
      },
      forceExit,
    }))

    await shutdown()

    expect(calls).toEqual([
      'pauseWorker',
      'stopDispatcher',
      'stopReconciler',
      'drainWorker:30000',
      'closeConnections',
      'flushErrors:2000',
    ])
    expect(forceExit).not.toHaveBeenCalled()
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
      logFailure: () => { logFailure(); throw new Error('logger failed') },
      forceExit: vi.fn(),
    })

    await shutdown()

    expect(logFailure).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['stopDispatcher', 'stopReconciler', 'closeConnections'])
  })

  it('attaches a rejection handler to signal-triggered shutdown', () => {
    const caught = vi.fn()
    const shutdown = vi.fn(() => ({ catch: caught }) as unknown as Promise<void>)

    createWorkerShutdownSignalListener(shutdown)()

    expect(caught).toHaveBeenCalledOnce()
  })
})
