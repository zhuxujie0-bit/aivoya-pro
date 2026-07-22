import type { NodeConfig } from '@aivoya/config'
import { describe, expect, it, vi } from 'vitest'
import { createWorkerRuntime, type DependencyProbe } from './runtime.js'
import { createAbortableLoopRole, createProcessorWorkerRole, createWorkerRoles } from './roles.js'

function probe(name: string, calls: string[]): DependencyProbe {
  return {
    start: vi.fn(async () => { calls.push(`start:${name}`) }),
    stop: vi.fn(async () => { calls.push(`stop:${name}`) }),
  }
}

describe('createWorkerRoles', () => {
  it('starts only selected roles and applies local and global processor concurrency', async () => {
    const calls: string[] = []
    const processors = vi.fn((concurrency: number) => {
      calls.push(`local:${concurrency}`)
      return probe('processors', calls)
    })
    const outbox = vi.fn(() => probe('outbox', calls))
    const reconciler = vi.fn(() => probe('reconciler', calls))
    const queue = {
      setGlobalConcurrency: vi.fn(async (concurrency: number) => { calls.push(`global:${concurrency}`) }),
    }
    const config = {
      reliability: {
        workerRoles: ['processors'],
        workerConcurrency: 2,
        workerGlobalConcurrency: 3,
      },
    } as unknown as NodeConfig

    const runtime = createWorkerRuntime(createWorkerRoles(config, { queue, processors, outbox, reconciler }))
    await runtime.start()

    expect(processors).toHaveBeenCalledWith(2)
    expect(outbox).not.toHaveBeenCalled()
    expect(reconciler).not.toHaveBeenCalled()
    expect(queue.setGlobalConcurrency).toHaveBeenCalledWith(3)
    expect(calls.indexOf('global:3')).toBeLessThan(calls.indexOf('start:processors'))
    await runtime.stop()
  })

  it('rejects local concurrency above the deployment ceiling', () => {
    const config = {
      reliability: {
        workerRoles: ['processors'],
        workerConcurrency: 4,
        workerGlobalConcurrency: 3,
      },
    } as unknown as NodeConfig
    const factory = () => probe('unused', [])

    expect(() => createWorkerRoles(config, {
      queue: { setGlobalConcurrency: async () => undefined },
      processors: factory,
      outbox: factory,
      reconciler: factory,
    })).toThrow('WORKER_CONCURRENCY must not exceed WORKER_GLOBAL_CONCURRENCY')
  })

  it('clears a failed loop during stop so runtime cleanup can be retried', async () => {
    const role = createAbortableLoopRole(async (signal) => {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      throw new Error('dispatcher stopped with a failure')
    })
    await role.start()

    await expect(role.stop()).rejects.toThrow('dispatcher stopped with a failure')
    await expect(role.stop()).resolves.toBeUndefined()
  })

  it('pauses immediately and force-closes a processor after the drain deadline', async () => {
    vi.useFakeTimers()
    const pause = vi.fn(() => new Promise<void>(() => undefined))
    const close = vi.fn(async () => undefined)
    const role = createProcessorWorkerRole({
      queueName: 'jobs',
      redisConnection: {} as never,
      reliability: {
        bullmqPrefix: 'test',
        workerConcurrency: 1,
      } as NodeConfig['reliability'],
      runner: {} as never,
      createWorker: () => ({ waitUntilReady: async () => undefined, pause, close }),
    })
    await role.start()

    await role.pause()
    const draining = role.drain(30_000)
    await vi.advanceTimersByTimeAsync(30_000)

    await expect(draining).resolves.toBe(false)
    expect(pause).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledWith(true)
    vi.useRealTimers()
  })

  it('creates and starts a processor only once', async () => {
    const createWorker = vi.fn(() => ({
      waitUntilReady: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    }))
    const role = createProcessorWorkerRole(processorInput(createWorker))

    await role.start()
    await role.start()

    expect(createWorker).toHaveBeenCalledOnce()
    expect(createWorker.mock.results[0]?.value.waitUntilReady).toHaveBeenCalledOnce()
    await role.stop()
  })

  it('force-closes a processor that fails readiness and permits a clean retry', async () => {
    const readyFailure = new Error('redis unavailable')
    const first = {
      waitUntilReady: vi.fn(async () => { throw readyFailure }),
      pause: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    }
    const second = {
      waitUntilReady: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    }
    const createWorker = vi.fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second)
    const role = createProcessorWorkerRole(processorInput(createWorker))

    await expect(role.start()).rejects.toBe(readyFailure)
    await role.start()

    expect(first.close).toHaveBeenCalledWith(true)
    expect(createWorker).toHaveBeenCalledTimes(2)
    expect(second.waitUntilReady).toHaveBeenCalledOnce()
    await role.stop()
  })
})

function processorInput(createWorker: () => {
  waitUntilReady(): Promise<void>
  pause(): Promise<void>
  close(force?: boolean): Promise<void>
}) {
  return {
    queueName: 'jobs',
    redisConnection: {} as never,
    reliability: {
      bullmqPrefix: 'test',
      workerConcurrency: 1,
    } as NodeConfig['reliability'],
    runner: {} as never,
    createWorker,
  }
}
