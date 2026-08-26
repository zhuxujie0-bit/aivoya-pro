import { S3Client, UploadPartCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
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
          useFactory: () => {
            const s3ClientConfig = {
              region,
              forcePathStyle: storage.forcePathStyle,
              credentials: { accessKeyId, secretAccessKey },
            }
            // Server-side ops (create/complete/head/get) use the internal endpoint.
            const client = new S3Client({ ...s3ClientConfig, endpoint })
            // Presigned URLs are consumed by the BROWSER (upload PUT / download GET), so they must
            // carry a public, https-reachable host. When S3_PUBLIC_ENDPOINT is set, sign with a
            // separate client bound to it; otherwise fall back to the internal client (dev/local).
            const signerClient = storage.publicEndpoint
              ? new S3Client({ ...s3ClientConfig, endpoint: storage.publicEndpoint })
              : client
            return new S3ObjectStorageProvider({
              client,
              bucket,
              signUrl: (_client, command, options) => command instanceof UploadPartCommand
                ? getSignedUrl(signerClient, command, options)
                : getSignedUrl(signerClient, command, options),
            })
          },
        },
      ],
      exports: [OBJECT_STORAGE_PROVIDER, UploadStore, UploadsService],
    }
  }
}
