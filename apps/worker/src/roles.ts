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
}): DependencyProbe {
  let worker: Worker<JobEnvelope> | undefined
  return {
    async start() {
      worker = new Worker<JobEnvelope>(input.queueName, (job) => input.runner.run(job), {
        connection: input.redisConnection.duplicate(),
        prefix: input.reliability.bullmqPrefix,
        concurrency: input.reliability.workerConcurrency,
        settings: {
          backoffStrategy: (attemptsMade) => retryDelay(attemptsMade),
        },
      })
      await worker.waitUntilReady()
    },
    async stop() {
      await worker?.close()
      worker = undefined
    },
  }
}
