import { describe, expect, it, vi } from 'vitest'
import {
  checkWorkerReadiness,
  createWorkerDependencyProbe,
  createWorkerHealthRuntime,
  type WorkerReadinessDependencies,
} from './worker-readiness.js'

const ok = vi.fn().mockResolvedValue(undefined)
const fail = vi.fn().mockRejectedValue(new Error('postgresql://secret@internal'))

describe('checkWorkerReadiness', () => {
  it.each([
    [{ postgresql: fail, redis: ok }, false],
    [{ postgresql: ok, redis: fail }, false],
    [{ postgresql: ok, redis: ok }, true],
  ] as const)('requires both PostgreSQL and Redis', async (dependencies, ready) => {
    expect(await checkWorkerReadiness(dependencies)).toEqual({ ready })
  })

  it('bounds a dependency that never settles', async () => {
    vi.useFakeTimers()
    try {
      const result = checkWorkerReadiness({
        postgresql: () => new Promise<void>(() => undefined),
        redis: async () => undefined,
      })

      await vi.advanceTimersByTimeAsync(750)

      await expect(result).resolves.toEqual({ ready: false })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('createWorkerDependencyProbe', () => {
  function dependencies(overrides: Partial<WorkerReadinessDependencies> = {}) {
    return {
      postgresql: vi.fn(async () => undefined),
      redis: vi.fn(async () => undefined),
      closePostgresql: vi.fn(async () => undefined),
      closeRedis: vi.fn(async () => undefined),
      ...overrides,
    }
  }

  it('starts only when PostgreSQL and Redis are ready', async () => {
    const ready = dependencies()
    await expect(createWorkerDependencyProbe(ready).start()).resolves.toBeUndefined()

    const unavailable = dependencies({
      redis: vi.fn(async () => { throw new Error('redis://secret@internal') }),
    })
    await expect(createWorkerDependencyProbe(unavailable, { attempts: 1 }).start())
      .rejects.toThrow('WORKER_REDIS_UNAVAILABLE')
    await expect(createWorkerDependencyProbe(unavailable, { attempts: 1 }).start())
      .rejects.not.toThrow('redis://secret@internal')
  })

  it('retries startup readiness five times at one-second intervals before succeeding', async () => {
    vi.useFakeTimers()
    try {
      const input = dependencies({
        postgresql: vi.fn()
          .mockRejectedValueOnce(new Error('cold start'))
          .mockRejectedValueOnce(new Error('cold start'))
          .mockResolvedValue(undefined),
      })
      const starting = createWorkerDependencyProbe(input).start()

      await vi.advanceTimersByTimeAsync(1_999)
      expect(input.postgresql).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      await expect(starting).resolves.toBeUndefined()
      expect(input.postgresql).toHaveBeenCalledTimes(3)
      expect(input.redis).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the failed dependency stage with a fixed safe code after five attempts', async () => {
    vi.useFakeTimers()
    try {
      const input = dependencies({
        postgresql: vi.fn(async () => { throw new Error('postgresql://secret@internal') }),
      })
      const starting = createWorkerDependencyProbe(input).start()
      const rejected = expect(starting).rejects.toMatchObject({
        stage: 'postgres',
        safeCode: 'WORKER_POSTGRES_UNAVAILABLE',
      })
      await vi.runAllTimersAsync()

      await rejected
      expect(input.postgresql).toHaveBeenCalledTimes(5)
      expect(input.closePostgresql).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes owned resources after a readiness startup failure', async () => {
    const input = dependencies({
      postgresql: vi.fn(async () => { throw new Error('postgresql://secret@internal') }),
    })
    const probe = createWorkerDependencyProbe(input, { attempts: 1 })

    await expect(probe.start()).rejects.toThrow('WORKER_POSTGRES_UNAVAILABLE')

    expect(input.closePostgresql).toHaveBeenCalledOnce()
    expect(input.closeRedis).toHaveBeenCalledOnce()
  })

  it('closes both PostgreSQL and Redis once during shutdown', async () => {
    const input = dependencies()
    const probe = createWorkerDependencyProbe(input)

    await probe.start()
    await probe.stop()
    await probe.stop()

    expect(input.closePostgresql).toHaveBeenCalledOnce()
    expect(input.closeRedis).toHaveBeenCalledOnce()
  })

  it('still closes Redis when PostgreSQL close fails', async () => {
    const input = dependencies({
      closePostgresql: vi.fn(async () => { throw new Error('database close failed') }),
    })

    await expect(createWorkerDependencyProbe(input).stop()).rejects.toThrow('database close failed')
    expect(input.closeRedis).toHaveBeenCalledOnce()
  })
})

describe('createWorkerHealthRuntime', () => {
  it('reconnects an ended Redis client before retrying ping', async () => {
    let status = 'end'
    const redis = {
      get status() { return status },
      connect: vi.fn(async () => { status = 'ready' }),
      ping: vi.fn(async () => 'PONG'),
      quit: vi.fn(async () => 'OK'),
      disconnect: vi.fn(),
    }
    const probe = createWorkerHealthRuntime({
      database: {
        $queryRawUnsafe: vi.fn(async () => [{ value: 1 }]),
        $disconnect: vi.fn(async () => undefined),
      },
      redis,
    }, { attempts: 1 })

    await expect(probe.start()).resolves.toBeUndefined()
    expect(redis.connect).toHaveBeenCalledOnce()
    expect(redis.ping).toHaveBeenCalledOnce()
  })

  it('probes owned PostgreSQL and Redis clients and closes both', async () => {
    const database = {
      $queryRawUnsafe: vi.fn(async () => [{ value: 1 }]),
      $disconnect: vi.fn(async () => undefined),
    }
    const redis = {
      status: 'ready',
      ping: vi.fn(async () => 'PONG'),
      quit: vi.fn(async () => 'OK'),
      disconnect: vi.fn(),
    }
    const probe = createWorkerHealthRuntime({ database, redis })

    await probe.start()
    await probe.stop()

    expect(database.$queryRawUnsafe).toHaveBeenCalledWith('SELECT 1')
    expect(redis.ping).toHaveBeenCalledOnce()
    expect(database.$disconnect).toHaveBeenCalledOnce()
    expect(redis.quit).toHaveBeenCalledOnce()
  })

  it('rejects a non-PONG Redis response with a safe startup error', async () => {
    const probe = createWorkerHealthRuntime({
      database: {
        $queryRawUnsafe: vi.fn(async () => [{ value: 1 }]),
        $disconnect: vi.fn(async () => undefined),
      },
      redis: {
        status: 'ready',
        ping: vi.fn(async () => 'NO redis://secret@internal'),
        quit: vi.fn(async () => 'OK'),
        disconnect: vi.fn(),
      },
    }, { attempts: 1 })

    await expect(probe.start()).rejects.toThrow('WORKER_REDIS_UNAVAILABLE')
    await expect(probe.start()).rejects.not.toThrow('redis://secret@internal')
  })

  it('force-disconnects Redis when graceful shutdown fails', async () => {
    const redis = {
      status: 'ready',
      ping: vi.fn(async () => 'PONG'),
      quit: vi.fn(async () => { throw new Error('quit failed') }),
      disconnect: vi.fn(),
    }
    const probe = createWorkerHealthRuntime({
      database: {
        $queryRawUnsafe: vi.fn(async () => [{ value: 1 }]),
        $disconnect: vi.fn(async () => undefined),
      },
      redis,
    })

    await probe.start()
    await expect(probe.stop()).resolves.toBeUndefined()

    expect(redis.disconnect).toHaveBeenCalledOnce()
  })
})
