import { S3Client } from '@aws-sdk/client-s3'
import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import {
  AuditService,
  IdempotentCommandService,
  UploadStore,
  withTenantTransaction,
} from '@aivoya/database'
import { S3ObjectStorageProvider } from '@aivoya/provider-sdk'

import { AuthModule } from '../auth/auth.module.js'
import { UploadsController } from './uploads.controller.js'
import {
  OBJECT_STORAGE_PROVIDER,
  UPLOAD_NODE_CONFIG,
  UploadsService,
} from './uploads.service.js'

@Module({})
export class UploadsModule {
  static register(config: NodeConfig): DynamicModule {
    const storage = config.storage
    if (!storage.enabled || !storage.endpoint || !storage.region || !storage.accessKeyId
      || !storage.secretAccessKey || !storage.bucket) {
      throw new Error('Phase one upload storage is not fully configured')
    }
    const endpoint = storage.endpoint
    const region = storage.region
    const accessKeyId = storage.accessKeyId
    const secretAccessKey = storage.secretAccessKey
    const bucket = storage.bucket
    return {
      module: UploadsModule,
      imports: [AuthModule],
      controllers: [UploadsController],
      providers: [
        UploadStore,
        AuditService,
        UploadsService,
        { provide: UPLOAD_NODE_CONFIG, useValue: config },
        {
          provide: IdempotentCommandService,
          useFactory: () => new IdempotentCommandService(withTenantTransaction, {
            ttlHours: config.reliability.idempotencyTtlHours,
            responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
            waitMs: config.reliability.idempotencyWaitMs,
          }),
        },
        {
          provide: OBJECT_STORAGE_PROVIDER,
          useFactory: () => new S3ObjectStorageProvider({
            client: new S3Client({
              endpoint,
              region,
              forcePathStyle: storage.forcePathStyle,
              credentials: { accessKeyId, secretAccessKey },
            }),
            bucket,
          }),
        },
      ],
      exports: [OBJECT_STORAGE_PROVIDER, UploadStore, UploadsService],
    }
  }
}
