import { S3Client } from '@aws-sdk/client-s3'
import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuditService, EventStore, IdempotentCommandService, JobStore, OutboxStore, ProductJobStore, ProductStore, QuotaService, withTenantTransaction } from '@aivoya/database'
import { S3ObjectStorageProvider } from '@aivoya/provider-sdk'
import { AuthModule } from '../auth/auth.module.js'
import { OBJECT_STORAGE_PROVIDER } from '../uploads/uploads.service.js'
import { ProductsController } from './products.controller.js'
import { PRODUCT_PARSE_COMMAND_HOOK, PRODUCTS_NODE_CONFIG, PRODUCTS_TRANSACTION_RUNNER, ProductsService } from './products.service.js'

@Module({})
export class ProductsModule {
  static register(config: NodeConfig, uploadsModule?: DynamicModule): DynamicModule {
    const storageProvider = uploadsModule ? [] : [readOnlyStorageProvider(config)]
    return { module: ProductsModule, imports: [AuthModule, ...(uploadsModule ? [uploadsModule] : [])], controllers: [ProductsController], providers: [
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
      { provide: PRODUCTS_TRANSACTION_RUNNER, useValue: withTenantTransaction },
      ...storageProvider,
      { provide: IdempotentCommandService, useFactory: () => new IdempotentCommandService(withTenantTransaction, {
        ttlHours: config.reliability.idempotencyTtlHours,
        responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
        waitMs: config.reliability.idempotencyWaitMs,
      }) },
    ] }
  }
}

function readOnlyStorageProvider(config: NodeConfig) {
  const storage = config.storage
  if (!storage.enabled || !storage.endpoint || !storage.region || !storage.accessKeyId
    || !storage.secretAccessKey || !storage.bucket) {
    throw new Error('Phase one product evidence storage is not fully configured')
  }
  const { endpoint, region, accessKeyId, secretAccessKey, bucket, forcePathStyle } = storage
  return {
    provide: OBJECT_STORAGE_PROVIDER,
    useFactory: () => new S3ObjectStorageProvider({
      client: new S3Client({
        endpoint,
        region,
        forcePathStyle,
        credentials: { accessKeyId, secretAccessKey },
      }),
      bucket,
    }),
  }
}
