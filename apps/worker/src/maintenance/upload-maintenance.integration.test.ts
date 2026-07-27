import { randomUUID } from 'node:crypto'

import { S3Client } from '@aws-sdk/client-s3'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { S3ObjectStorageProvider, StorageProviderError } from '@aivoya/provider-sdk'
import { startMinioFixture, type MinioFixture } from '@aivoya/provider-sdk/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { UploadMaintenance } from './upload-maintenance.js'

describe('UploadMaintenance', () => {
  let minio: MinioFixture
  const admin = getPostgres16Fixture().createAdminClient()

  beforeAll(async () => { minio = await startMinioFixture() })
  afterAll(async () => {
    await admin.$disconnect()
    await minio?.stop()
  })

  it('expires and aborts only bounded uploads from active tenants', async () => {
    const active = await seedTenant('active')
    const inactive = await seedTenant('inactive')
    const provider = new S3ObjectStorageProvider({
      client: new S3Client(minio.clientConfig), bucket: minio.bucket,
    })
    const expiredHandle = await provider.createMultipart({
      key: `tenants/${active.tenantId}/uploads/${randomUUID()}/expired.pdf`, contentType: 'application/pdf',
    }, providerContext(active.tenantId))
    const activeHandle = await provider.createMultipart({
      key: `tenants/${active.tenantId}/uploads/${randomUUID()}/active.pdf`, contentType: 'application/pdf',
    }, providerContext(active.tenantId))
    const overflowHandle = await provider.createMultipart({
      key: `tenants/${active.tenantId}/uploads/${randomUUID()}/overflow.pdf`, contentType: 'application/pdf',
    }, providerContext(active.tenantId))
    const inactiveHandle = await provider.createMultipart({
      key: `tenants/${inactive.tenantId}/uploads/${randomUUID()}/inactive.pdf`, contentType: 'application/pdf',
    }, providerContext(inactive.tenantId))
    const expiredId = await seedUpload(active, expiredHandle, new Date(0))
    const activeId = await seedUpload(active, activeHandle, new Date(Date.now() + 60_000))
    const overflowId = await seedUpload(active, overflowHandle, new Date(1))
    const inactiveId = await seedUpload(inactive, inactiveHandle, new Date(0))

    const maintenance = new UploadMaintenance(provider, {
      listActiveTenantIds: async () => [active.tenantId],
    })
    vi.spyOn(provider, 'abortMultipart').mockRejectedValueOnce(
      new StorageProviderError('STORAGE_UNAVAILABLE', true),
    )
    await expect(maintenance.expireAndAbort(new Date(), 1)).resolves.toEqual({
      claimed: 1, expired: 0, failed: 1,
    })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: expiredId } }))
      .resolves.toMatchObject({ status: 'INITIATED' })

    await expect(maintenance.expireAndAbort(new Date(), 1)).resolves.toEqual({
      claimed: 1, expired: 1, failed: 0,
    })

    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: expiredId } }))
      .resolves.toMatchObject({ status: 'EXPIRED' })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: activeId } }))
      .resolves.toMatchObject({ status: 'INITIATED' })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: overflowId } }))
      .resolves.toMatchObject({ status: 'INITIATED' })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: inactiveId } }))
      .resolves.toMatchObject({ status: 'INITIATED' })
    await expect(provider.completeMultipart({
      ...expiredHandle,
      parts: [{ partNumber: 1, etag: '"missing-part"' }],
    }, providerContext(active.tenantId)))
      .rejects.toMatchObject({ code: 'STORAGE_UPLOAD_NOT_FOUND' })

    await provider.abortMultipart(activeHandle, providerContext(active.tenantId))
    await provider.abortMultipart(overflowHandle, providerContext(active.tenantId))
    await provider.abortMultipart(inactiveHandle, providerContext(inactive.tenantId))
  })

  async function seedTenant(label: string) {
    const actor = await admin.user.create({
      data: { emailNormalized: `${label}-${randomUUID()}@aivoya.local`, displayName: label },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `${label}-${randomUUID()}`, name: label, createdById: actor.id },
    })
    return { tenantId: tenant.id, actorId: actor.id }
  }

  async function seedUpload(
    owner: { tenantId: string; actorId: string },
    handle: { key: string; uploadId: string },
    expiresAt: Date,
  ) {
    const row = await admin.fileUpload.create({ data: {
      tenantId: owner.tenantId,
      providerKey: 's3',
      providerUploadId: handle.uploadId,
      objectKey: handle.key,
      originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf',
      declaredSize: 10n,
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt,
      createdById: owner.actorId,
    } })
    return row.id
  }
})

function providerContext(tenantId: string) {
  return { tenantId, requestId: randomUUID(), signal: new AbortController().signal }
}
