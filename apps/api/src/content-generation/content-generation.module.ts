import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import {
  AssetStore,
  AuditService,
  EventStore,
  GenerationStore,
  IdempotentCommandService,
  JobStore,
  OutboxStore,
  QuotaService,
  withTenantTransaction,
} from '@aivoya/database'

import { AuthModule } from '../auth/auth.module.js'
import { ContentGenerationController } from './content-generation.controller.js'
import {
  CONTENT_GENERATION_COMMAND_HOOK,
  CONTENT_GENERATION_NODE_CONFIG,
  ContentGenerationService,
} from './content-generation.service.js'

@Module({})
export class ContentGenerationModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: ContentGenerationModule,
      imports: [AuthModule],
      controllers: [ContentGenerationController],
      providers: [
        AssetStore,
        AuditService,
        QuotaService,
        ContentGenerationService,
        {
          provide: GenerationStore,
          useFactory: () => new GenerationStore(new JobStore(new OutboxStore({
            batchSize: config.reliability.outboxBatchSize,
            leaseMs: config.reliability.outboxLeaseMs,
            maxAttempts: config.reliability.outboxMaxAttempts,
            maxAgeMs: config.reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
            maxDelayMs: config.reliability.outboxMaxDelayMs,
          }), new EventStore())),
        },
        {
          provide: IdempotentCommandService,
          useFactory: () => new IdempotentCommandService(withTenantTransaction, {
            ttlHours: config.reliability.idempotencyTtlHours,
            responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
            waitMs: config.reliability.idempotencyWaitMs,
          }),
        },
        { provide: CONTENT_GENERATION_NODE_CONFIG, useValue: config },
        { provide: CONTENT_GENERATION_COMMAND_HOOK, useValue: {} },
      ],
    }
  }
}
