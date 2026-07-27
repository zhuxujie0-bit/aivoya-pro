import type { NodeConfig } from '@aivoya/config'
import type { JobEnvelope } from '@aivoya/contracts'
import { Worker } from 'bullmq'
import type { Redis } from 'ioredis'
import { retryDelay } from './processors/retry-policy.js'
import type { JobRunner } from './processors/job-runner.js'
import type { DependencyProbe } from './runtime.js'

export type WorkerRoleFactory = (concurrency: number) => DependencyProbe
export type WorkerLoopFactory = () => DependencyProbe

export interface WorkerRoleDependencies {
  readonly queue: { setGlobalConcurrency(concurrency: number): Promise<unknown> }
  readonly processors?: WorkerRoleFactory
  readonly outbox?: WorkerLoopFactory
  readonly reconciler?: WorkerLoopFactory
}

type ProcessorWorker = Pick<Worker<JobEnvelope>, 'waitUntilReady' | 'pause' | 'close'>

export interface ProcessorWorkerRole extends DependencyProbe {
  pause(): Promise<void>
  drain(timeoutMs: number): Promise<boolean>
}

export function createWorkerRoles(
  config: NodeConfig,
  dependencies: WorkerRoleDependencies,
): DependencyProbe[] {
  const reliability = config.reliability
  if (reliability.workerConcurrency > reliability.workerGlobalConcurrency) {
    throw new Error('WORKER_CONCURRENCY must not exceed WORKER_GLOBAL_CONCURRENCY')
  }

  const selected = new Set(reliability.workerRoles)
  const roles: DependencyProbe[] = []
  if (selected.has('processors') && dependencies.processors) {
    roles.push({
      async start() {
        await dependencies.queue.setGlobalConcurrency(reliability.workerGlobalConcurrency)
      },
      stop: async () => undefined,
    })
    roles.push(dependencies.processors(reliability.workerConcurrency))
  }
  if (selected.has('outbox') && dependencies.outbox) roles.push(dependencies.outbox())
  if (selected.has('reconciler') && dependencies.reconciler) roles.push(dependencies.reconciler())
  return roles
}

export function createAbortableLoopRole(run: (signal: AbortSignal) => Promise<void>): DependencyProbe {
  let controller: AbortController | undefined
  let running: Promise<void> | undefined
  return {
    async start() {
      if (running) return
      controller = new AbortController()
      running = run(controller.signal)
      await Promise.resolve()
    },
    async stop() {
      controller?.abort()
      try {
        await running
      } finally {
        running = undefined
        controller = undefined
      }
    },
  }
}

export function createProcessorWorkerRole(input: {
  queueName: string
  redisConnection: Redis
  reliability: NodeConfig['reliability']
  runner: JobRunner
  createWorker?: () => ProcessorWorker
}): ProcessorWorkerRole {
  let worker: ProcessorWorker | undefined
  let pausePromise: Promise<void> | undefined
  let startPromise: Promise<void> | undefined

  const drain = async (timeoutMs: number): Promise<boolean> => {
    const current = worker
    if (!current) return true
    if (!pausePromise) pausePromise = current.pause()
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs))
    })
    const paused = pausePromise.then(() => true, () => false)
    const graceful = await Promise.race([paused, deadline])
    if (timer) clearTimeout(timer)
    await current.close(!graceful)
    if (worker === current) worker = undefined
    pausePromise = undefined
    return graceful
  }

  return {
    async start() {
      if (worker) {
        await startPromise
        return
      }
      const candidate = input.createWorker?.() ?? new Worker<JobEnvelope>(
        input.queueName,
        (job) => input.runner.run(job),
        {
          connection: input.redisConnection.duplicate(),
          prefix: input.reliability.bullmqPrefix,
          concurrency: input.reliability.workerConcurrency,
          settings: {
            backoffStrategy: (attemptsMade) => retryDelay(attemptsMade),
          },
        },
      )
      worker = candidate
      startPromise = candidate.waitUntilReady().then(() => undefined)
      try {
        await startPromise
      } catch (error) {
        if (worker === candidate) worker = undefined
        pausePromise = undefined
        try { await candidate.close(true) } catch { /* preserve readiness failure */ }
        throw error
      } finally {
        startPromise = undefined
      }
    },
    async pause() {
      if (!worker || pausePromise) return
      pausePromise = worker.pause()
      void pausePromise.catch(() => undefined)
      await Promise.resolve()
    },
    drain,
    async stop() {
      await drain(30_000)
    },
  }
}
