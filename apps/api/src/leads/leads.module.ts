import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import {
  AuditService,
  IdempotentCommandService,
  ImportBatchStore,
  LeadStore,
  withTenantTransaction,
} from '@aivoya/database'
import { AuthModule } from '../auth/auth.module.js'
import { LeadsController } from './leads.controller.js'
import { LeadsService } from './leads.service.js'

@Module({})
export class LeadsModule {
  static register(config: NodeConfig): DynamicModule {
    const leads = new LeadStore()
    return {
      module: LeadsModule,
      imports: [AuthModule],
      controllers: [LeadsController],
      providers: [
        LeadsService, AuditService,
        { provide: LeadStore, useValue: leads },
        { provide: ImportBatchStore, useValue: new ImportBatchStore(leads) },
        { provide: IdempotentCommandService, useFactory: () => new IdempotentCommandService(
          withTenantTransaction,
          {
            ttlHours: config.reliability.idempotencyTtlHours,
            responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
            waitMs: config.reliability.idempotencyWaitMs,
          },
        ) },
      ],
    }
  }
}
