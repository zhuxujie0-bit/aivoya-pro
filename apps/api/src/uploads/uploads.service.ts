import { extname } from 'node:path'
import { randomUUID } from 'node:crypto'

import { Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import {
  uploadViewSchema,
  type CompleteUploadRequest,
  type CreateUploadRequest,
  type UploadView,
} from '@aivoya/contracts'
import {
  AuditService,
  type FileUploadPurpose,
  IdempotentCommandService,
  UploadStore,
  withTenantTransaction,
} from '@aivoya/database'
import {
  tenantUploadObjectKey,
  type ObjectStorageProvider,
  type ProviderExecutionContext,
} from '@aivoya/provider-sdk'

import type { AuthContext } from '../auth/auth-context.js'
import {
  FileInspectionError,
  inspectObject,
  type FileInspectionErrorCode,
} from './file-inspection.js'
import { UploadHttpError, rethrowUploadError } from './uploads.errors.js'

export const OBJECT_STORAGE_PROVIDER = Symbol.for('aivoya.object-storage-provider')
export const UPLOAD_NODE_CONFIG = Symbol('UPLOAD_NODE_CONFIG')

const acceptedTypes = new Map<string, readonly string[]>([
  ['application/pdf', ['.pdf']],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ['.docx']],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ['.xlsx']],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', ['.pptx']],
  ['image/png', ['.png']],
  ['image/jpeg', ['.jpg', '.jpeg']],
  ['image/webp', ['.webp']],
  ['video/mp4', ['.mp4']],
  ['video/quicktime', ['.mov']],
  ['text/plain', ['.txt']],
  ['text/csv', ['.csv']],
  ['application/zip', ['.zip']],
])

@Injectable()
export class UploadsService {
  constructor(
    @Inject(OBJECT_STORAGE_PROVIDER) private readonly storage: ObjectStorageProvider,
    @Inject(UploadStore) private readonly uploads: UploadStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(UPLOAD_NODE_CONFIG) private readonly config: NodeConfig,
  ) {}

  async create(
    auth: AuthContext,
    requestId: string,
    idempotencyKey: string | undefined,
    body: CreateUploadRequest,
    signal: AbortSignal,
    purpose: FileUploadPurpose = 'GENERIC',
  ) {
    const size = BigInt(body.size)
    this.validateDeclaredFile(body, size)
    const context = this.context(auth, requestId)
    try {
      return await this.idempotency.execute({
        context,
        scope: `POST ${uploadCollectionPath(purpose)}`,
        idempotencyKey,
        method: 'POST',
        routeTemplate: uploadCollectionPath(purpose),
        contentType: 'application/json',
        body,
      }, async (tx) => {
        const id = randomUUID()
        const objectKey = tenantUploadObjectKey(auth.tenantId, id, body.originalName)
        const provider = await this.storage.createMultipart({
          key: objectKey,
          contentType: body.declaredMimeType,
          metadata: { uploadId: id, tenantId: auth.tenantId, purpose },
        }, this.providerContext(auth, requestId, signal))
        const partSize = BigInt(this.config.storage.partSizeBytes)
        const partCount = Number((size + partSize - 1n) / partSize)
        const expiresAt = new Date(Date.now() + this.config.storage.uploadTtlSeconds * 1_000)
        const upload = await this.uploads.create(tx, {
          id,
          tenantId: auth.tenantId,
          purpose,
          providerKey: 's3',
          providerUploadId: provider.uploadId,
          objectKey,
          originalName: body.originalName,
          declaredMimeType: body.declaredMimeType,
          declaredSize: size,
          ...(body.sha256 === undefined ? {} : { declaredSha256: body.sha256 }),
          partSize,
          partCount,
          expiresAt,
          createdById: auth.actorId,
        })
        await this.audit.append(tx, context, {
          action: 'UPLOAD_CREATED', resourceType: 'file_upload', resourceId: upload.id, outcome: 'SUCCESS',
          after: { status: upload.status, originalName: upload.originalName, declaredMimeType: upload.declaredMimeType, declaredSize: upload.declaredSize.toString() },
        })
        return {
          statusCode: 201,
          body: {
            uploadId: upload.id,
            partSize: upload.partSize.toString(),
            partCount: upload.partCount,
            expiresAt: upload.expiresAt.toISOString(),
          },
          headers: { location: `/api/v1/uploads/${upload.id}` },
        }
      })
    } catch (error) {
      rethrowUploadError(error)
    }
  }

  async signParts(
    auth: AuthContext,
    requestId: string,
    id: string,
    partNumbers: readonly number[],
    signal: AbortSignal,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    const context = this.context(auth, requestId)
    const result = await withTenantTransaction(context, async (tx) => {
      const upload = await this.uploads.get(tx, id, requiredPurpose)
      if (!upload) throw new UploadHttpError('UPLOAD_NOT_FOUND', 404)
      if (upload.expiresAt <= new Date() && ['INITIATED', 'UPLOADING', 'VERIFYING'].includes(upload.status)) {
        return {
          upload: await this.uploads.expire(tx, id, new Date(), requiredPurpose),
          expired: true,
        }
      }
      return { upload, expired: false }
    })
    if (result.expired) throw new UploadHttpError('UPLOAD_EXPIRED', 410)
    if (!['INITIATED', 'UPLOADING'].includes(result.upload.status)) {
      throw new UploadHttpError('UPLOAD_STATE_CONFLICT', 409)
    }
    if (partNumbers.some((number) => number > result.upload.partCount)) {
      throw new UploadHttpError('UPLOAD_PART_OUT_OF_RANGE', 400)
    }
    const providerContext = this.providerContext(auth, requestId, signal)
    const parts = await Promise.all(partNumbers.map(async (partNumber) => {
      const signed = await this.storage.signPart({
        key: result.upload.objectKey,
        uploadId: result.upload.providerUploadId,
        partNumber,
        expiresInSeconds: this.config.storage.signedUrlTtlSeconds,
      }, providerContext)
      return { partNumber, url: signed.url, expiresAt: signed.expiresAt.toISOString() }
    }))
    return { parts }
  }

  async complete(
    auth: AuthContext,
    requestId: string,
    idempotencyKey: string | undefined,
    id: string,
    body: CompleteUploadRequest,
    signal: AbortSignal,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    const context = this.context(auth, requestId)
    try {
      const result = await this.idempotency.executeDetached<
        Awaited<ReturnType<UploadStore['markVerifying']>>,
        | { kind: 'verified'; mimeType: string; size: bigint; sha256: string }
        | { kind: 'rejected'; code: FileInspectionErrorCode },
        UploadView | { error: true; code: string }
      >({
        context,
        scope: `POST ${uploadCollectionPath(requiredPurpose)}/${id}/complete`,
        idempotencyKey,
        method: 'POST',
        routeTemplate: `${uploadCollectionPath(requiredPurpose)}/:id/complete`,
        contentType: 'application/json',
        body,
      }, {
        prepare: async (tx) => {
          const current = await this.uploads.get(tx, id, requiredPurpose)
          if (!current) throw new UploadHttpError('UPLOAD_NOT_FOUND', 404)
          if (!hasEveryPart(body.parts, current.partCount)) {
            throw new UploadHttpError('UPLOAD_PARTS_INCOMPLETE', 400)
          }
          return this.uploads.markVerifying(tx, id, new Date(), requiredPurpose)
        },
        execute: async (upload) => {
          const providerContext = this.providerContext(auth, requestId, signal)
          try {
            await this.storage.completeMultipart({
              key: upload.objectKey,
              uploadId: upload.providerUploadId,
              parts: body.parts,
            }, providerContext)
            const stored = await this.storage.headObject({ key: upload.objectKey }, providerContext)
            if (stored.size !== upload.declaredSize) throw new FileInspectionError('FILE_SIZE_MISMATCH')
            const inspected = await inspectObject(
              await this.storage.getObject({ key: upload.objectKey }, providerContext),
              {
                maxBytes: this.config.storage.maxBytes,
                expectedSize: upload.declaredSize,
                originalName: upload.originalName,
                declaredMimeType: upload.declaredMimeType,
              },
            )
            if (upload.declaredSha256 && upload.declaredSha256 !== inspected.sha256) {
              throw new FileInspectionError('FILE_HASH_MISMATCH')
            }
            return { kind: 'verified' as const, mimeType: inspected.mimeType, size: inspected.size, sha256: inspected.sha256 }
          } catch (error) {
            if (!(error instanceof FileInspectionError)) throw error
            await this.storage.deleteObject({ key: upload.objectKey }, providerContext).catch(() => undefined)
            return { kind: 'rejected' as const, code: error.code }
          }
        },
        finalize: async (tx, upload, external) => {
          if (external.kind === 'rejected') {
            await this.uploads.abort(tx, id, requiredPurpose)
            await this.audit.append(tx, context, {
              action: 'UPLOAD_VERIFICATION_FAILED', resourceType: 'file_upload', resourceId: upload.id, outcome: 'FAILURE',
              after: { status: 'ABORTED', code: external.code },
            })
            return { statusCode: 422, body: { error: true as const, code: external.code } }
          }
          const completed = await this.uploads.complete(tx, id, {
            detectedMimeType: external.mimeType,
            verifiedSize: external.size,
            sha256: external.sha256,
            completedAt: new Date(),
          }, requiredPurpose)
          await this.audit.append(tx, context, {
            action: 'UPLOAD_COMPLETED', resourceType: 'file_upload', resourceId: completed.id, outcome: 'SUCCESS',
            after: { status: completed.status, detectedMimeType: completed.detectedMimeType, verifiedSize: completed.verifiedSize?.toString(), sha256: completed.sha256 },
          })
          return { statusCode: 200, body: this.view(completed) }
        },
        compensate: async (tx, upload, error) => {
          const failed = await this.uploads.fail(tx, upload.id, requiredPurpose)
          await this.audit.append(tx, context, {
            action: 'UPLOAD_VERIFICATION_FAILED', resourceType: 'file_upload', resourceId: upload.id, outcome: 'FAILURE',
            after: { status: failed.status, code: safeErrorCode(error) },
          })
        },
      })
      if ('error' in result.body) throw new UploadHttpError(result.body.code, result.statusCode)
      return result
    } catch (error) {
      rethrowUploadError(error)
    }
  }

  async abort(
    auth: AuthContext,
    requestId: string,
    idempotencyKey: string | undefined,
    id: string,
    signal: AbortSignal,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    const context = this.context(auth, requestId)
    try {
      const result = await this.idempotency.execute<null | { error: true; code: string }>({
        context,
        scope: `DELETE ${uploadCollectionPath(requiredPurpose)}/${id}`,
        idempotencyKey,
        method: 'DELETE',
        routeTemplate: `${uploadCollectionPath(requiredPurpose)}/:id`,
        contentType: 'application/json',
        body: null,
      }, async (tx) => {
        const upload = await this.uploads.get(tx, id, requiredPurpose)
        if (!upload) return { statusCode: 404, body: { error: true as const, code: 'UPLOAD_NOT_FOUND' } }
        await this.storage.abortMultipart({
          key: upload.objectKey, uploadId: upload.providerUploadId,
        }, this.providerContext(auth, requestId, signal))
        const aborted = await this.uploads.abort(tx, id, requiredPurpose)
        await this.audit.append(tx, context, {
          action: 'UPLOAD_ABORTED', resourceType: 'file_upload', resourceId: id, outcome: 'SUCCESS',
          after: { status: aborted.status },
        })
        return { statusCode: 204, body: null }
      })
      if (result.body && 'error' in result.body) {
        throw new UploadHttpError(result.body.code, result.statusCode)
      }
      return result
    } catch (error) {
      rethrowUploadError(error)
    }
  }

  async get(
    auth: AuthContext,
    requestId: string,
    id: string,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ): Promise<UploadView> {
    const upload = await withTenantTransaction(
      this.context(auth, requestId),
      (tx) => this.uploads.get(tx, id, requiredPurpose),
    )
    if (!upload) throw new UploadHttpError('UPLOAD_NOT_FOUND', 404)
    return this.view(upload)
  }

  private validateDeclaredFile(body: CreateUploadRequest, size: bigint): void {
    if (size > BigInt(this.config.storage.maxBytes)) throw new UploadHttpError('FILE_TOO_LARGE', 413)
    const extensions = acceptedTypes.get(body.declaredMimeType.toLowerCase())
    if (!extensions || !extensions.includes(extname(body.originalName).toLowerCase())) {
      throw new UploadHttpError('FILE_TYPE_UNSUPPORTED', 415)
    }
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }

  private providerContext(auth: AuthContext, requestId: string, signal: AbortSignal): ProviderExecutionContext {
    return { tenantId: auth.tenantId, requestId, signal }
  }

  private view(upload: {
    id: string; originalName: string; declaredMimeType: string; detectedMimeType: string | null;
    declaredSize: bigint; verifiedSize: bigint | null; sha256: string | null; status: string;
    partSize: bigint; partCount: number; expiresAt: Date; completedAt: Date | null; createdAt: Date;
  }): UploadView {
    return uploadViewSchema.parse({
      id: upload.id,
      originalName: upload.originalName,
      declaredMimeType: upload.declaredMimeType,
      detectedMimeType: upload.detectedMimeType,
      declaredSize: upload.declaredSize.toString(),
      verifiedSize: upload.verifiedSize?.toString() ?? null,
      sha256: upload.sha256,
      status: upload.status,
      partSize: upload.partSize.toString(),
      partCount: upload.partCount,
      expiresAt: upload.expiresAt.toISOString(),
      completedAt: upload.completedAt?.toISOString() ?? null,
      createdAt: upload.createdAt.toISOString(),
    })
  }
}

function uploadCollectionPath(purpose: FileUploadPurpose): string {
  return purpose === 'CONTENT_ASSET_WORKFLOW'
    ? '/api/v1/content-assets/uploads'
    : '/api/v1/uploads'
}

function hasEveryPart(parts: readonly { partNumber: number }[], partCount: number): boolean {
  if (parts.length !== partCount) return false
  const numbers = [...parts].map(({ partNumber }) => partNumber).sort((left, right) => left - right)
  return numbers.every((number, index) => number === index + 1)
}

function safeErrorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : 'UPLOAD_VERIFICATION_FAILED'
}
