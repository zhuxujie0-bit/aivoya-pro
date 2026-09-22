import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { type DynamicModule, Module } from '@nestjs/common'
import { type NodeConfig, validateS3PublicEndpoint } from '@aivoya/config'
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
import {
  S3StorageHealthIndicator,
  STORAGE_HEALTH_INDICATOR,
} from './storage-health.js'
import { signingWindowStart, windowCompensatedExpiry } from './signing-window.js'

const INTERNAL_S3_CLIENT = Symbol('INTERNAL_S3_CLIENT')

@Module({})
export class UploadsModule {
  static register(config: NodeConfig): DynamicModule {
    const storage = config.storage
    if (!storage.enabled || !storage.endpoint || !storage.region || !storage.accessKeyId
      || !storage.secretAccessKey || !storage.bucket) {
      throw new Error('Phase one upload storage is not fully configured')
    }
    if (storage.publicEndpoint) {
      validateS3PublicEndpoint(
        storage.publicEndpoint,
        config.nodeEnv === 'production' || config.appEnv === 'production',
      )
    }
    const endpoint = storage.endpoint
    const region = storage.region
    const accessKeyId = storage.accessKeyId
    const secretAccessKey = storage.secretAccessKey
    const bucket = storage.bucket
    return {
      module: UploadsModule,
      global: true,
      imports: [AuthModule],
      controllers: [UploadsController],
      providers: [
        UploadStore,
        AuditService,
        UploadsService,
        { provide: UPLOAD_NODE_CONFIG, useValue: config },
        {
          provide: INTERNAL_S3_CLIENT,
          useFactory: () => new S3Client({
            region,
            forcePathStyle: storage.forcePathStyle,
            credentials: { accessKeyId, secretAccessKey },
            endpoint,
          }),
        },
        {
          provide: STORAGE_HEALTH_INDICATOR,
          useFactory: (client: S3Client) => new S3StorageHealthIndicator(
            client,
            bucket,
            storage.publicEndpoint,
          ),
          inject: [INTERNAL_S3_CLIENT],
        },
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
          useFactory: (client: S3Client) => {
            const s3ClientConfig = {
              region,
              forcePathStyle: storage.forcePathStyle,
              credentials: { accessKeyId, secretAccessKey },
            }
            // Server-side ops (create/complete/head/get) use the internal endpoint.
            // Presigned URLs are consumed by the BROWSER (upload PUT / download GET), so they must
            // carry a public, https-reachable host. When S3_PUBLIC_ENDPOINT is set, sign with a
            // separate client bound to it; otherwise fall back to the internal client (dev/local).
            const signerClient = storage.publicEndpoint
              ? new S3Client({ ...s3ClientConfig, endpoint: storage.publicEndpoint })
              : client
            return new S3ObjectStorageProvider({
              client,
              bucket,
              signUrl: (_client, command, options) => {
                // 只有**下载**地址需要对齐签发时刻：它们会被 <img>/浏览器按完整 URL 缓存，
                // 每次重签就等于每次重下（详见 signing-window.ts）。上传是一次性动作、
                // 不经浏览器缓存，保持原样即可，也避免为它平白拉长凭据寿命。
                if (!(command instanceof GetObjectCommand)) {
                  return getSignedUrl(signerClient, command, options)
                }
                const expiresIn = options?.expiresIn
                return getSignedUrl(signerClient, command, {
                  ...options,
                  signingDate: signingWindowStart(new Date()),
                  ...(expiresIn === undefined ? {} : { expiresIn: windowCompensatedExpiry(expiresIn) }),
                })
              },
            })
          },
          inject: [INTERNAL_S3_CLIENT],
        },
      ],
      exports: [OBJECT_STORAGE_PROVIDER, STORAGE_HEALTH_INDICATOR, UploadStore, UploadsService],
    }
  }
}
