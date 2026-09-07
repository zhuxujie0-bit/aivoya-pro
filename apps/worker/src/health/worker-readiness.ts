import type { DependencyProbe } from '../runtime.js'
import { WorkerStartupStageError, type WorkerStartupStage } from '../bootstrap.js'

const WORKER_DEPENDENCY_TIMEOUT_MS = 750
export const WORKER_STARTUP_READINESS_ATTEMPTS = 5
export const WORKER_STARTUP_RETRY_INTERVAL_MS = 1_000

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
    connect?(): Promise<void>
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

async function checkWorkerReadinessAttempt(
  dependencies: WorkerReadinessDependencies,
): Promise<readonly WorkerStartupStage[]> {
  const results = await Promise.allSettled([
    bounded(dependencies.postgresql),
    bounded(dependencies.redis),
  ])
  return (['postgres', 'redis'] as const).filter((_, index) => results[index]?.status === 'rejected')
}

export async function checkWorkerReadiness(
  dependencies: WorkerReadinessDependencies,
): Promise<{ ready: boolean }> {
  const failedStages = await checkWorkerReadinessAttempt(dependencies)
  return { ready: failedStages.length === 0 }
}

export interface WorkerStartupReadinessOptions {
  readonly attempts?: number
  readonly retryIntervalMs?: number
  readonly wait?: (milliseconds: number) => Promise<void>
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export function createWorkerDependencyProbe(
  dependencies: WorkerReadinessDependencies,
  options: WorkerStartupReadinessOptions = {},
): DependencyProbe {
  let closed = false
  const attempts = options.attempts ?? WORKER_STARTUP_READINESS_ATTEMPTS
  const retryIntervalMs = options.retryIntervalMs ?? WORKER_STARTUP_RETRY_INTERVAL_MS
  const wait = options.wait ?? sleep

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
      let failedStages: readonly WorkerStartupStage[] = []
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        failedStages = await checkWorkerReadinessAttempt(dependencies)
        if (failedStages.length === 0) return
        if (attempt < attempts) await wait(retryIntervalMs)
      }
      await closeDependencies()
      const stage = failedStages[0] ?? 'postgres'
      throw new WorkerStartupStageError(stage)
    },
    async stop() {
      const failures = await closeDependencies()
      if (failures.length === 1) throw failures[0]
      if (failures.length > 1) throw new AggregateError(failures, 'Worker dependency shutdown failed')
    },
  }
}

export function createWorkerHealthRuntime(
  input: WorkerHealthRuntimeInput,
  options: WorkerStartupReadinessOptions = {},
): DependencyProbe {
  return createWorkerDependencyProbe({
    postgresql: async () => {
      await input.database.$queryRawUnsafe('SELECT 1')
    },
    redis: async () => {
      if (input.redis.status === 'end') await input.redis.connect?.()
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
  }, options)
}
