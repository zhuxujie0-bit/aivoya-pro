import { Inject, Injectable } from '@nestjs/common'
import {
  HEALTH_DEPENDENCIES,
  type DependencyStatus,
  type HealthDependency,
  type HealthResponse,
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
  ) {}

  live(): HealthResponse {
    return { status: 'ok' }
  }

  async ready(): Promise<HealthResponse> {
    const dependencies = await Promise.all(this.dependencies.map(boundedCheck))
    const requiredFailure = dependencies.some((result, index) => (
      result.status === 'unavailable' && this.dependencies[index]?.requiredForApi
    ))
    const optionalFailure = dependencies.some((result) => result.status === 'unavailable')

    return {
      status: requiredFailure ? 'unavailable' : optionalFailure ? 'degraded' : 'ok',
      dependencies,
    }
  }
}
