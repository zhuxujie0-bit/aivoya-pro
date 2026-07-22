import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuditService, IdempotentCommandService, QuotaService, withTenantTransaction } from '@aivoya/database'
import { AuthModule } from '../auth/auth.module.js'
import { JobRecoveryService, SYSTEM_JOBS_NODE_CONFIG } from './job-recovery.service.js'
import { SystemJobsController } from './system-jobs.controller.js'

@Module({})
export class SystemJobsModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: SystemJobsModule,
      imports: [AuthModule],
      controllers: [SystemJobsController],
      providers: [
        {
          provide: IdempotentCommandService,
          useFactory: () => new IdempotentCommandService(withTenantTransaction, {
            ttlHours: config.reliability.idempotencyTtlHours,
            responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
            waitMs: config.reliability.idempotencyWaitMs,
          }),
        },
        QuotaService,
        AuditService,
        JobRecoveryService,
        { provide: SYSTEM_JOBS_NODE_CONFIG, useValue: config },
      ],
    }
  }
}
