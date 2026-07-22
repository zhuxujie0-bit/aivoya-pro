import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { IdempotentCommandService, KnowledgeStore, withTenantTransaction } from '@aivoya/database'

import { AuthModule } from '../auth/auth.module.js'
import { KnowledgeController } from './knowledge.controller.js'
import { KnowledgeService } from './knowledge.service.js'

@Module({})
export class KnowledgeModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: KnowledgeModule,
      imports: [AuthModule],
      controllers: [KnowledgeController],
      providers: [
        KnowledgeStore,
        KnowledgeService,
        { provide: IdempotentCommandService, useFactory: () => new IdempotentCommandService(withTenantTransaction, {
          ttlHours: config.reliability.idempotencyTtlHours,
          responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
          waitMs: config.reliability.idempotencyWaitMs,
        }) },
      ],
    }
  }
}
