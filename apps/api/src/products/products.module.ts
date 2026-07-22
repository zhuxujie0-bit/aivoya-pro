import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuditService, IdempotentCommandService, ProductStore, withTenantTransaction } from '@aivoya/database'
import { AuthModule } from '../auth/auth.module.js'
import { ProductsController } from './products.controller.js'
import { ProductsService } from './products.service.js'

@Module({})
export class ProductsModule {
  static register(config: NodeConfig): DynamicModule {
    return { module: ProductsModule, imports: [AuthModule], controllers: [ProductsController], providers: [
      ProductStore, AuditService, ProductsService,
      { provide: IdempotentCommandService, useFactory: () => new IdempotentCommandService(withTenantTransaction, {
        ttlHours: config.reliability.idempotencyTtlHours,
        responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
        waitMs: config.reliability.idempotencyWaitMs,
      }) },
    ] }
  }
}
