import { describe, expect, it, vi } from 'vitest'

import { createMemoryEventProjectorRuntime } from './memory-event-projector-runtime.js'

describe('createMemoryEventProjectorRuntime', () => {
  it('starts once and aborts the coordinator before stop resolves', async () => {
    let observedSignal: AbortSignal | undefined
    const coordinator = {
      run: vi.fn((signal: AbortSignal) => {
        observedSignal = signal
        return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      }),
    }
    const runtime = createMemoryEventProjectorRuntime(coordinator)

    await runtime.start()
    await runtime.start()
    expect(coordinator.run).toHaveBeenCalledOnce()
    expect(observedSignal?.aborted).toBe(false)

    await runtime.stop()
    expect(observedSignal?.aborted).toBe(true)
  })
})
