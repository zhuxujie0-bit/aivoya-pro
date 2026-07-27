import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import {
  AuditService,
  IdempotentCommandService,
  QuotaService,
  withTenantTransaction,
} from '@aivoya/database'
import { AuthModule } from '../auth/auth.module.js'
import { TestJobsController } from './test-jobs.controller.js'
import {
  SYSTEM_TEST_NODE_CONFIG,
  TEST_JOB_COMMAND_HOOK,
  TestJobsService,
  type TestJobCommandHook,
} from './test-jobs.service.js'

@Module({})
export class SystemTestModule {
  static register(config: NodeConfig, hook: TestJobCommandHook = {}): DynamicModule {
    return {
      module: SystemTestModule,
      imports: [AuthModule],
      controllers: [TestJobsController],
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
        TestJobsService,
        { provide: SYSTEM_TEST_NODE_CONFIG, useValue: config },
        { provide: TEST_JOB_COMMAND_HOOK, useValue: hook },
      ],
    }
  }
}
