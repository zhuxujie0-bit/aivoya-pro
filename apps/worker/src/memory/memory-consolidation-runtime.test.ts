import { describe, expect, it, vi } from 'vitest'

import { createMemoryConsolidationRuntime } from './memory-consolidation-runtime.js'

describe('createMemoryConsolidationRuntime', () => {
  it('probes Hindsight before starting consolidation and aborts on stop', async () => {
    const calls: string[] = []
    let observedSignal: AbortSignal | undefined
    const runtime = createMemoryConsolidationRuntime({
      engine: { probe: async () => { calls.push('probe') } },
      coordinator: { run: async (signal) => {
        calls.push('run')
        observedSignal = signal
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      } },
    })

    await runtime.start()
    expect(calls).toEqual(['probe', 'run'])
    expect(observedSignal?.aborted).toBe(false)

    await runtime.stop()
    expect(observedSignal?.aborted).toBe(true)
  })

  it('does not start consolidation if Hindsight is unavailable', async () => {
    const run = vi.fn(async () => undefined)
    const runtime = createMemoryConsolidationRuntime({
      engine: { probe: async () => { throw new Error('unavailable') } },
      coordinator: { run },
    })

    await expect(runtime.start()).rejects.toThrow('unavailable')
    expect(run).not.toHaveBeenCalled()
  })
})
