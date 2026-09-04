import type { NodeConfig } from '@aivoya/config'

import { createWorkerRuntime, type DependencyProbe, type WorkerRuntime } from './runtime.js'

export type WorkerStartupStage = 'postgres' | 'redis' | 'bullmq' | 'roles' | 'workload' | 'config'

const WORKER_STARTUP_SAFE_CODES = {
  postgres: 'WORKER_POSTGRES_UNAVAILABLE',
  redis: 'WORKER_REDIS_UNAVAILABLE',
  bullmq: 'WORKER_BULLMQ_STARTUP_FAILED',
  roles: 'WORKER_ROLES_STARTUP_FAILED',
  workload: 'WORKER_WORKLOAD_STARTUP_FAILED',
  config: 'WORKER_CONFIG_INVALID',
} as const satisfies Record<WorkerStartupStage, string>

export type WorkerStartupSafeCode = typeof WORKER_STARTUP_SAFE_CODES[WorkerStartupStage]

export class WorkerStartupStageError extends Error {
  readonly stage: WorkerStartupStage
  readonly safeCode: WorkerStartupSafeCode

  constructor(stage: WorkerStartupStage, cause?: unknown) {
    const safeCode = WORKER_STARTUP_SAFE_CODES[stage]
    super(safeCode, { cause })
    this.name = 'WorkerStartupStageError'
    this.stage = stage
    this.safeCode = safeCode
  }
}

export async function runWorkerStartupStage<T>(
  stage: WorkerStartupStage,
  operation: () => T | Promise<T>,
): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (findWorkerStartupStageError(error)) throw error
    throw new WorkerStartupStageError(stage, error)
  }
}

export function workerStartupFailureRecord(error: unknown): Readonly<{
  event: 'worker.startup.failed'
  stage: WorkerStartupStage
  safeCode: WorkerStartupSafeCode
}> {
  const staged = findWorkerStartupStageError(error)
  return {
    event: 'worker.startup.failed',
    stage: staged?.stage ?? 'workload',
    safeCode: staged?.safeCode ?? 'WORKER_WORKLOAD_STARTUP_FAILED',
  }
}

function findWorkerStartupStageError(error: unknown): WorkerStartupStageError | undefined {
  if (error instanceof WorkerStartupStageError) return error
  if (error instanceof AggregateError) {
    for (const nested of error.errors) {
      const staged = findWorkerStartupStageError(nested)
      if (staged) return staged
    }
  }
  if (error instanceof Error && error.cause !== undefined) {
    return findWorkerStartupStageError(error.cause)
  }
  return undefined
}

function stagedProbe(
  probe: DependencyProbe,
  stage: WorkerStartupStage,
): DependencyProbe {
  return {
    start: () => runWorkerStartupStage(stage, () => probe.start()),
    stop: () => probe.stop(),
  }
}

export interface WorkerBootstrapRuntimeInput {
  readonly config: Pick<NodeConfig, 'storage'>
  readonly resources: readonly DependencyProbe[]
  readonly health: DependencyProbe
  readonly workloads?: readonly DependencyProbe[]
  readonly roles: readonly DependencyProbe[]
  readonly createUploadMaintenanceRole: (
    storage: NodeConfig['storage'],
  ) => DependencyProbe
}

export function createWorkerBootstrapRuntime(
  input: WorkerBootstrapRuntimeInput,
): WorkerRuntime {
  const maintenance = input.config.storage.enabled
    ? input.createUploadMaintenanceRole(input.config.storage)
    : undefined

  return createWorkerRuntime([
    ...input.resources.map((resource) => stagedProbe(resource, 'bullmq')),
    input.health,
    ...(input.workloads ?? []).map((workload) => stagedProbe(workload, 'workload')),
    ...(maintenance ? [stagedProbe(maintenance, 'workload')] : []),
    ...input.roles.map((role) => stagedProbe(role, 'roles')),
  ])
}
