import { describe, expect, it, vi } from 'vitest'
import { createWorkerRuntime } from './runtime.js'

describe('WorkerRuntime', () => {
  it('starts in declaration order and stops in reverse order', async () => {
    const calls: string[] = []
    const first = { start: vi.fn(async () => { calls.push('start:first') }), stop: vi.fn(async () => { calls.push('stop:first') }) }
    const second = { start: vi.fn(async () => { calls.push('start:second') }), stop: vi.fn(async () => { calls.push('stop:second') }) }
    const runtime = createWorkerRuntime([first, second])
    await runtime.start()
    await runtime.stop()
    expect(calls).toEqual(['start:first', 'start:second', 'stop:second', 'stop:first'])
  })

  it('rolls back already-started probes if startup fails', async () => {
    const stop = vi.fn(async () => undefined)
    const runtime = createWorkerRuntime([
      { start: vi.fn(async () => undefined), stop },
      { start: vi.fn(async () => { throw new Error('redis unavailable') }), stop: vi.fn() },
    ])
    await expect(runtime.start()).rejects.toThrow('redis unavailable')
    expect(stop).toHaveBeenCalledOnce()
  })
})
