import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'

import { AuthModule } from '../auth/auth.module.js'
import { JobsController } from './jobs.controller.js'
import { JOBS_NODE_CONFIG, JobsService } from './jobs.service.js'

@Module({})
export class JobsModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: JobsModule,
      imports: [AuthModule],
      controllers: [JobsController],
      providers: [JobsService, { provide: JOBS_NODE_CONFIG, useValue: config }],
    }
  }
}
