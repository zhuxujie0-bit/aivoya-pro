import type { DependencyProbe } from '../runtime.js'

const WORKER_DEPENDENCY_TIMEOUT_MS = 750

export interface WorkerReadinessDependencies {
  postgresql(): Promise<void>
  redis(): Promise<void>
  closePostgresql?: () => Promise<void>
  closeRedis?: () => Promise<void>
}

export interface WorkerHealthRuntimeInput {
  readonly database: {
    $queryRawUnsafe(sql: string): Promise<unknown>
    $disconnect(): Promise<void>
  }
  readonly redis: {
    readonly status: string
    ping(): Promise<string>
    quit(): Promise<unknown>
    disconnect(): void
  }
}

async function bounded(check: () => Promise<void>): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      check(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('WORKER_DEPENDENCY_TIMEOUT')),
          WORKER_DEPENDENCY_TIMEOUT_MS,
        )
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

export async function checkWorkerReadiness(
  dependencies: WorkerReadinessDependencies,
): Promise<{ ready: boolean }> {
  const results = await Promise.allSettled([
    bounded(dependencies.postgresql),
    bounded(dependencies.redis),
  ])
  return { ready: results.every((result) => result.status === 'fulfilled') }
}

export function createWorkerDependencyProbe(
  dependencies: WorkerReadinessDependencies,
): DependencyProbe {
  let closed = false

  async function closeDependencies(): Promise<unknown[]> {
    if (closed) return []
    closed = true
    const results = await Promise.allSettled([
      dependencies.closePostgresql?.(),
      dependencies.closeRedis?.(),
    ])
    return results
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map(({ reason }) => reason)
  }

  return {
    async start() {
      const result = await checkWorkerReadiness(dependencies)
      if (!result.ready) {
        await closeDependencies()
        throw new Error('WORKER_DEPENDENCIES_UNAVAILABLE')
      }
    },
    async stop() {
      const failures = await closeDependencies()
      if (failures.length === 1) throw failures[0]
      if (failures.length > 1) throw new AggregateError(failures, 'Worker dependency shutdown failed')
    },
  }
}

export function createWorkerHealthRuntime(input: WorkerHealthRuntimeInput): DependencyProbe {
  return createWorkerDependencyProbe({
    postgresql: async () => {
      await input.database.$queryRawUnsafe('SELECT 1')
    },
    redis: async () => {
      if (await input.redis.ping() !== 'PONG') throw new Error('WORKER_REDIS_UNAVAILABLE')
    },
    closePostgresql: () => input.database.$disconnect(),
    closeRedis: async () => {
      if (input.redis.status !== 'ready') {
        input.redis.disconnect()
        return
      }
      try {
        await input.redis.quit()
      } catch {
        input.redis.disconnect()
      }
    },
  })
}
