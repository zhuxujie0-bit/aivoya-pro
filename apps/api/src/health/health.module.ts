import { Inject, type DynamicModule, Module, type OnApplicationShutdown } from '@nestjs/common'
import { HealthController } from './health.controller.js'
import { HealthService } from './health.service.js'
import { HEALTH_DEPENDENCIES, type HealthDependency } from './health.types.js'

const HEALTH_RESOURCE_CLOSE = Symbol('HEALTH_RESOURCE_CLOSE')

class HealthResourceLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(HEALTH_RESOURCE_CLOSE)
    private readonly closeResources: () => Promise<void>,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.closeResources()
  }
}

@Module({})
export class HealthModule {
  static register(
    dependencies: readonly HealthDependency[],
    closeResources: () => Promise<void> = async () => undefined,
  ): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [
        { provide: HEALTH_DEPENDENCIES, useValue: dependencies },
        { provide: HEALTH_RESOURCE_CLOSE, useValue: closeResources },
        HealthService,
        HealthResourceLifecycle,
      ],
    }
  }
}
