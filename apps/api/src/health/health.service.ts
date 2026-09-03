import { Inject, Injectable, Optional } from '@nestjs/common'
import {
  STORAGE_HEALTH_INDICATOR,
  type StorageHealthIndicator,
} from '../uploads/storage-health.js'
import {
  HEALTH_DEPENDENCIES,
  type DependencyStatus,
  type HealthDependency,
  type ApiHealthResponse,
  type HealthResponse,
  type StorageHealth,
} from './health.types.js'

const DEPENDENCY_TIMEOUT_MS = 750

async function boundedCheck(dependency: HealthDependency): Promise<DependencyStatus> {
  const startedAt = performance.now()
  let timeout: ReturnType<typeof setTimeout> | undefined

  try {
    await Promise.race([
      dependency.check(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('HEALTH_DEPENDENCY_TIMEOUT')), DEPENDENCY_TIMEOUT_MS)
      }),
    ])
    return {
      name: dependency.name,
      status: 'ok',
      latencyMs: Math.round(performance.now() - startedAt),
    }
  } catch {
    return {
      name: dependency.name,
      status: 'unavailable',
      latencyMs: Math.round(performance.now() - startedAt),
    }
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(HEALTH_DEPENDENCIES)
    private readonly dependencies: readonly HealthDependency[],
    @Optional()
    @Inject(STORAGE_HEALTH_INDICATOR)
    private readonly storage?: StorageHealthIndicator,
  ) {}

  live(): HealthResponse {
    return { status: 'ok' }
  }

  async ready(): Promise<ApiHealthResponse> {
    const [dependencies, storage] = await Promise.all([
      Promise.all(this.dependencies.map(boundedCheck)),
      this.storageHealth(),
    ])
    const requiredFailure = dependencies.some((result, index) => (
      result.status === 'unavailable' && this.dependencies[index]?.requiredForApi
    ))
    const optionalFailure = dependencies.some((result) => result.status === 'unavailable')
      || storage.internalEndpoint === 'unavailable'

    return {
      status: requiredFailure ? 'unavailable' : optionalFailure ? 'degraded' : 'ok',
      dependencies,
      storage,
    }
  }

  private unconfiguredOrPendingStorage(): StorageHealth {
    return this.storage
      ? { internalEndpoint: 'available', publicEndpoint: this.storage.publicEndpoint }
      : { internalEndpoint: 'not-configured', publicEndpoint: 'not-configured' }
  }

  private async storageHealth(): Promise<StorageHealth> {
    if (!this.storage) return this.unconfiguredOrPendingStorage()
    const result = await boundedCheck({
      name: 'object-storage-bucket',
      requiredForApi: false,
      check: () => this.storage!.check(),
    })
    return {
      internalEndpoint: result.status === 'ok' ? 'available' : 'unavailable',
      publicEndpoint: this.storage.publicEndpoint,
    }
  }
}
