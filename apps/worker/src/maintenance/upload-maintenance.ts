import { randomUUID } from 'node:crypto'

import {
  ActiveTenantCatalog,
  Prisma,
  withTenantTransaction,
  type TenantTransactionContext,
} from '@aivoya/database'
import {
  StorageProviderError,
  type ObjectStorageProvider,
  type ProviderExecutionContext,
} from '@aivoya/provider-sdk'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

type TenantCatalog = Pick<ActiveTenantCatalog, 'listActiveTenantIds'>
type TransactionRunner = typeof withTenantTransaction
type ClaimedUpload = Readonly<{
  id: string
  tenantId: string
  objectKey: string
  providerUploadId: string
}>

export type UploadMaintenanceSummary = Readonly<{
  claimed: number
  expired: number
  failed: number
}>

export class UploadMaintenance {
  constructor(
    private readonly storage: ObjectStorageProvider,
    private readonly tenants: TenantCatalog,
    private readonly runTransaction: TransactionRunner = withTenantTransaction,
  ) {}

  async expireAndAbort(now: Date, limit: number): Promise<UploadMaintenanceSummary> {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new RangeError('limit must be a positive safe integer')
    const summary = { claimed: 0, expired: 0, failed: 0 }
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      const remaining = limit - summary.claimed
      if (remaining === 0) break
      const context = this.context(tenantId)
      const tenantSummary = await this.runTransaction(context, async (tx) => {
        const rows = await tx.$queryRaw<ClaimedUpload[]>(Prisma.sql`
          SELECT id,
            tenant_id AS "tenantId",
            object_key AS "objectKey",
            provider_upload_id AS "providerUploadId"
          FROM file_uploads
          WHERE tenant_id = ${tenantId}::uuid
            AND status IN ('INITIATED', 'UPLOADING', 'VERIFYING')
            AND consumed_at IS NULL
            AND expires_at <= ${now}
          ORDER BY expires_at ASC, id ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${remaining}
        `)
        let expired = 0
        let failed = 0
        for (const upload of rows) {
          try {
            await this.abortOrDelete(upload)
          } catch {
            failed += 1
            continue
          }
          const updated = await tx.fileUpload.updateMany({
            where: {
              id: upload.id,
              status: { in: ['INITIATED', 'UPLOADING', 'VERIFYING'] },
              expiresAt: { lte: now },
              consumedAt: null,
            },
            data: { status: 'EXPIRED' },
          })
          if (updated.count !== 1) throw new Error('Claimed upload changed before expiry finalization')
          expired += 1
        }
        return { claimed: rows.length, expired, failed }
      })

      summary.claimed += tenantSummary.claimed
      summary.expired += tenantSummary.expired
      summary.failed += tenantSummary.failed
    }
    return summary
  }

  private async abortOrDelete(upload: ClaimedUpload): Promise<void> {
    const context = this.providerContext(upload.tenantId)
    try {
      await this.storage.abortMultipart({
        key: upload.objectKey,
        uploadId: upload.providerUploadId,
      }, context)
    } catch (error) {
      if (!(error instanceof StorageProviderError) || error.code !== 'STORAGE_UPLOAD_NOT_FOUND') throw error
      await this.storage.deleteObject({ key: upload.objectKey }, context)
    }
  }

  private context(tenantId: string): TenantTransactionContext {
    return { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
  }

  private providerContext(tenantId: string): ProviderExecutionContext {
    return { tenantId, requestId: randomUUID(), signal: new AbortController().signal }
  }
}
