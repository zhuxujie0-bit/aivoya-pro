import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuditService, EventStore, IdempotentCommandService, JobStore, OutboxStore, ProductJobStore, ProductStore, QuotaService, withTenantTransaction } from '@aivoya/database'
import { AuthModule } from '../auth/auth.module.js'
import { ProductsController } from './products.controller.js'
import { PRODUCT_PARSE_COMMAND_HOOK, PRODUCTS_NODE_CONFIG, ProductsService } from './products.service.js'

@Module({})
export class ProductsModule {
  static register(config: NodeConfig): DynamicModule {
    return { module: ProductsModule, imports: [AuthModule], controllers: [ProductsController], providers: [
      ProductStore, AuditService, QuotaService, ProductsService,
      { provide: ProductJobStore, useFactory: () => new ProductJobStore(new JobStore(new OutboxStore({
        batchSize: config.reliability.outboxBatchSize,
        leaseMs: config.reliability.outboxLeaseMs,
        maxAttempts: config.reliability.outboxMaxAttempts,
        maxAgeMs: config.reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
        maxDelayMs: config.reliability.outboxMaxDelayMs,
      }), new EventStore())) },
      { provide: PRODUCTS_NODE_CONFIG, useValue: config },
      { provide: PRODUCT_PARSE_COMMAND_HOOK, useValue: {} },
      { provide: IdempotentCommandService, useFactory: () => new IdempotentCommandService(withTenantTransaction, {
        ttlHours: config.reliability.idempotencyTtlHours,
        responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
        waitMs: config.reliability.idempotencyWaitMs,
      }) },
    ] }
  }
}
