import type { NodeConfig } from '@aivoya/config'

import { createWorkerRuntime, type DependencyProbe, type WorkerRuntime } from './runtime.js'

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
    ...input.resources,
    input.health,
    ...(input.workloads ?? []),
    ...(maintenance ? [maintenance] : []),
    ...input.roles,
  ])
}
