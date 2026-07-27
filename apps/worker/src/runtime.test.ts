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

  it('does not start probes again after a successful start', async () => {
    const first = { start: vi.fn(async () => undefined), stop: vi.fn(async () => undefined) }
    const second = { start: vi.fn(async () => undefined), stop: vi.fn(async () => undefined) }
    const runtime = createWorkerRuntime([first, second])

    await runtime.start()
    await runtime.start()

    expect(first.start).toHaveBeenCalledOnce()
    expect(second.start).toHaveBeenCalledOnce()
  })

  it('continues reverse shutdown and retries a probe whose stop failed', async () => {
    const calls: string[] = []
    const first = {
      start: vi.fn(async () => { calls.push('start:first') }),
      stop: vi.fn(async () => { calls.push('stop:first') }),
    }
    const second = {
      start: vi.fn(async () => { calls.push('start:second') }),
      stop: vi.fn(async () => {
        calls.push('stop:second')
        if (second.stop.mock.calls.length === 1) throw new Error('second stop failed')
      }),
    }
    const runtime = createWorkerRuntime([first, second])

    await runtime.start()
    await expect(runtime.stop()).rejects.toThrow('second stop failed')
    expect(calls).toEqual(['start:first', 'start:second', 'stop:second', 'stop:first'])

    await runtime.stop()
    expect(second.stop).toHaveBeenCalledTimes(2)
    expect(first.stop).toHaveBeenCalledOnce()
  })

  it('preserves startup and rollback failures while retaining failed cleanup for retry', async () => {
    const startupError = new Error('redis unavailable')
    const rollbackError = new Error('database stop failed')
    const first = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => {
        if (first.stop.mock.calls.length === 1) throw rollbackError
      }),
    }
    const second = {
      start: vi.fn(async () => { throw startupError }),
      stop: vi.fn(async () => undefined),
    }
    const runtime = createWorkerRuntime([first, second])

    const failure = await runtime.start().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AggregateError)
    expect((failure as AggregateError).errors).toEqual([startupError, rollbackError])

    await runtime.stop()
    expect(first.stop).toHaveBeenCalledTimes(2)
    expect(second.stop).not.toHaveBeenCalled()
  })
})
