import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import { withTenantTransaction } from '../tenant-transaction.js'
import { AssetStore } from './asset-store.js'
import { BrandProfileStore } from './brand-profile-store.js'

describe('brand profile and asset stores', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const assets = new AssetStore()
  const brands = new BrandProfileStore()
  let actorId: string
  let tenantId: string
  let otherTenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({
      data: { emailNormalized: `assets-${randomUUID()}@aivoya.local`, displayName: 'Asset manager' },
    })
    actorId = actor.id
    const [tenant, other] = await Promise.all([
      admin.tenant.create({ data: { slug: `assets-${randomUUID()}`, name: 'Assets', createdById: actorId } }),
      admin.tenant.create({ data: { slug: `assets-other-${randomUUID()}`, name: 'Other assets', createdById: actorId } }),
    ])
    tenantId = tenant.id
    otherTenantId = other.id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  const transaction = <T>(callback: Parameters<typeof withTenantTransaction<T>>[1]) =>
    withTenantTransaction({ tenantId, actorId, requestId: randomUUID() }, callback)
  const generationTransaction = <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) =>
    workerTransaction({ tenantId, actorId, requestId: randomUUID() }, callback)

  it('creates one normalized sibling name and enforces a five-level acyclic folder tree', async () => {
    const root = await transaction((tx) => assets.createFolder(tx, {
      tenantId, actorId, name: '  Campaigns  ', parentId: null,
    }))
    expect(root).toMatchObject({ name: 'Campaigns', normalizedName: 'campaigns', parentId: null, version: 1 })
    await expect(transaction((tx) => assets.createFolder(tx, {
      tenantId, actorId, name: 'CAMPAIGNS', parentId: null,
    }))).rejects.toMatchObject({ code: 'FOLDER_NAME_CONFLICT' })

    const concurrent = await Promise.allSettled(Array.from({ length: 8 }, () =>
      transaction((tx) => assets.createFolder(tx, {
        tenantId, actorId, name: ' Concurrent Root ', parentId: null,
      }))))
    expect(concurrent.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(concurrent.filter(({ status }) => status === 'rejected').every((result) =>
      result.status === 'rejected'
      && (result.reason as { code?: string }).code === 'FOLDER_NAME_CONFLICT')).toBe(true)

    const chain = [root]
    for (let level = 2; level <= 5; level += 1) {
      chain.push(await transaction((tx) => assets.createFolder(tx, {
        tenantId, actorId, name: `Level ${level}`, parentId: chain.at(-1)!.id,
      })))
    }
    await expect(transaction((tx) => assets.createFolder(tx, {
      tenantId, actorId, name: 'Too deep', parentId: chain.at(-1)!.id,
    }))).rejects.toMatchObject({ code: 'FOLDER_DEPTH_EXCEEDED' })

    await expect(transaction((tx) => assets.moveFolder(
      tx, root.id, chain[1]!.id, root.version, actorId,
    ))).rejects.toMatchObject({ code: 'FOLDER_CYCLE' })
    await expect(transaction((tx) => assets.moveFolder(
      tx, chain[1]!.id, null, 99, actorId,
    ))).rejects.toMatchObject({ code: 'FOLDER_VERSION_CONFLICT' })

    const updateRoot = await createFolder('Update destination')
    const updateChild = await createFolder('Before update')
    const updated = await transaction((tx) => assets.updateFolder(tx, {
      id: updateChild.id, version: updateChild.version, actorId,
      name: 'After update', parentId: updateRoot.id,
    }))
    expect(updated).toMatchObject({ name: 'After update', parentId: updateRoot.id, version: 2 })
  })

  it('rejects archival of nonempty folders and archives empty folders optimistically', async () => {
    const root = await createFolder('Archive root')
    const child = await createFolder('Archive child', root.id)
    await expect(transaction((tx) => assets.archiveFolder(tx, {
      id: root.id, version: root.version, actorId,
    }))).rejects.toMatchObject({ code: 'FOLDER_NOT_EMPTY' })

    const archivedChild = await transaction((tx) => assets.archiveFolder(tx, {
      id: child.id, version: child.version, actorId,
    }))
    expect(archivedChild).toMatchObject({ status: 'ARCHIVED', version: 2 })
    const directAsset = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, folderId: root.id, kind: 'COPY', title: 'Inside root', body: 'Still occupied',
    }))
    await expect(transaction((tx) => assets.archiveFolder(tx, {
      id: root.id, version: root.version, actorId,
    }))).rejects.toMatchObject({ code: 'FOLDER_NOT_EMPTY' })
    await transaction((tx) => assets.archiveAsset(tx, {
      id: directAsset.id, version: directAsset.version, actorId,
    }))
    const archivedRoot = await transaction((tx) => assets.archiveFolder(tx, {
      id: root.id, version: root.version, actorId,
    }))
    expect(archivedRoot).toMatchObject({ status: 'ARCHIVED', version: 2 })
  })

  it('creates text and completed-upload binary assets with immutable versions', async () => {
    const folder = await createFolder('Manual assets')
    const product = await seedProduct(tenantId)
    const text = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, folderId: folder.id, productId: product.id, kind: 'COPY',
      title: 'Launch email', body: 'First immutable body', language: 'en', channel: 'EMAIL',
    }))
    expect(text).toMatchObject({
      folderId: folder.id, productId: product.id, kind: 'COPY', status: 'DRAFT',
      version: 1, currentVersion: { versionNumber: 1, title: 'Launch email', body: 'First immutable body' },
    })

    const uploadId = await seedCompletedUpload(tenantId)
    const binary = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, folderId: folder.id, kind: 'DOCUMENT', uploadId,
      title: 'Technical drawing',
    }))
    expect(binary.currentVersion).toMatchObject({
      body: null, mimeType: 'application/pdf', size: 10n, sha256: 'a'.repeat(64),
      objectKey: expect.stringContaining(`tenants/${tenantId}/uploads/`),
    })
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'DOCUMENT', uploadId, title: 'Consumed again',
    }))).rejects.toMatchObject({ code: 'ASSET_UPLOAD_ALREADY_CONSUMED' })

    const mixedUpload = await seedCompletedUpload(tenantId)
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'DOCUMENT', uploadId: mixedUpload,
      title: 'Mixed payload', body: 'Schema cannot persist both payload shapes',
    }))).rejects.toMatchObject({ code: 'ASSET_INVALID' })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: mixedUpload } }))
      .resolves.toMatchObject({ consumedAt: null })

    const mismatchedUpload = await seedCompletedUpload(tenantId)
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'IMAGE', uploadId: mismatchedUpload, title: 'PDF is not an image',
    }))).rejects.toMatchObject({ code: 'ASSET_INVALID' })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: mismatchedUpload } }))
      .resolves.toMatchObject({ consumedAt: null })
    const incompleteUpload = await seedIncompleteUpload(tenantId)
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'DOCUMENT', uploadId: incompleteUpload, title: 'Incomplete upload',
    }))).rejects.toMatchObject({ code: 'ASSET_UPLOAD_STATE_CONFLICT' })
    await expect(admin.fileUpload.findUniqueOrThrow({ where: { id: incompleteUpload } }))
      .resolves.toMatchObject({ consumedAt: null, status: 'INITIATED' })

    const concurrentUpload = await seedCompletedUpload(tenantId)
    const concurrentAssets = await Promise.allSettled(Array.from({ length: 8 }, (_, index) =>
      transaction((tx) => assets.createAsset(tx, {
        tenantId, actorId, kind: 'DOCUMENT', uploadId: concurrentUpload, title: `Concurrent ${index}`,
      }))))
    expect(concurrentAssets.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(concurrentAssets.filter(({ status }) => status === 'rejected').every((result) =>
      result.status === 'rejected'
      && (result.reason as { code?: string }).code === 'ASSET_UPLOAD_ALREADY_CONSUMED')).toBe(true)
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', title: 'Language too long', body: 'Text', language: 'x'.repeat(17),
    }))).rejects.toMatchObject({ code: 'ASSET_INVALID' })

    const revised = await transaction((tx) => assets.reviseAsset(tx, {
      id: text.id, version: text.version, actorId, title: 'Launch email v2', body: 'Second immutable body',
      changeNote: 'Legal edits',
    }))
    expect(revised).toMatchObject({
      version: 2, currentVersion: { versionNumber: 2, title: 'Launch email v2', body: 'Second immutable body' },
    })
    expect(await transaction((tx) => assets.listVersions(tx, { assetId: text.id, limit: 10 })))
      .toMatchObject({ items: [{ versionNumber: 2 }, { versionNumber: 1 }], nextCursor: null })
    await expect(admin.contentAssetVersion.update({
      where: { id: text.currentVersion.id }, data: { body: 'mutated' },
    })).rejects.toThrow('content_asset_versions is append-only')
    await expect(transaction((tx) => assets.reviseAsset(tx, {
      id: binary.id, version: binary.version, actorId, body: 'Cannot convert binary kind into text',
    }))).rejects.toMatchObject({ code: 'ASSET_INVALID' })
    const revisedBinary = await transaction((tx) => assets.reviseAsset(tx, {
      id: binary.id, version: binary.version, actorId,
      title: 'Technical drawing v2', language: 'en', changeNote: 'Metadata correction',
    }))
    expect(revisedBinary).toMatchObject({
      version: 2,
      currentVersion: {
        versionNumber: 2,
        title: 'Technical drawing v2',
        language: 'en',
        uploadId: null,
        objectKey: binary.currentVersion.objectKey,
        mimeType: binary.currentVersion.mimeType,
        size: binary.currentVersion.size,
        sha256: binary.currentVersion.sha256,
        changeNote: 'Metadata correction',
      },
    })
  })

  it('enforces optimistic edits, approval preconditions, and exact archive restore lifecycle', async () => {
    const asset = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', title: 'Review me', body: 'Substantive copy',
    }))
    await expect(transaction((tx) => assets.reviseAsset(tx, {
      id: asset.id, version: 99, actorId, title: 'Stale',
    }))).rejects.toMatchObject({ code: 'ASSET_VERSION_CONFLICT' })

    const approved = await transaction((tx) => assets.approveAsset(tx, {
      id: asset.id, version: asset.version, actorId,
    }))
    expect(approved).toMatchObject({ status: 'APPROVED', version: 2 })
    const revised = await transaction((tx) => assets.reviseAsset(tx, {
      id: asset.id, version: approved.version, actorId, body: 'Changed after approval',
    }))
    expect(revised).toMatchObject({ status: 'PENDING_REVIEW', version: 3 })
    await expect(transaction((tx) => assets.approveAsset(tx, {
      id: asset.id, version: approved.version, actorId,
    }))).rejects.toMatchObject({ code: 'ASSET_VERSION_CONFLICT' })

    const archived = await transaction((tx) => assets.archiveAsset(tx, {
      id: asset.id, version: revised.version, actorId,
    }))
    expect(archived).toMatchObject({
      status: 'ARCHIVED', version: 4, archivedFromStatus: 'PENDING_REVIEW', archivedById: actorId,
    })
    expect(archived.archivedAt).toBeInstanceOf(Date)
    await expect(transaction((tx) => assets.approveAsset(tx, {
      id: asset.id, version: archived.version, actorId,
    }))).rejects.toMatchObject({ code: 'ASSET_NOT_APPROVABLE' })

    const defaultPage = await transaction((tx) => assets.listAssets(tx, { limit: 100 }))
    expect(defaultPage.items.map(({ id }) => id)).not.toContain(asset.id)
    const archivePage = await transaction((tx) => assets.listAssets(tx, { limit: 100, status: 'ARCHIVED' }))
    expect(archivePage.items.map(({ id }) => id)).toContain(asset.id)

    await expect(transaction((tx) => assets.restoreAsset(tx, {
      id: asset.id, version: archived.version - 1, actorId,
    }))).rejects.toMatchObject({ code: 'ASSET_VERSION_CONFLICT' })
    const restored = await transaction((tx) => assets.restoreAsset(tx, {
      id: asset.id, version: archived.version, actorId,
    }))
    expect(restored).toMatchObject({
      status: 'PENDING_REVIEW', version: 5,
      archivedAt: null, archivedById: null, archivedFromStatus: null,
    })
    await expect(transaction((tx) => assets.restoreAsset(tx, {
      id: asset.id, version: restored.version, actorId,
    }))).rejects.toMatchObject({ code: 'ASSET_NOT_ARCHIVED' })

    const legacy = await createTextAsset('Legacy archive with unknown prior status')
    await admin.contentAsset.update({
      where: { id: legacy.id },
      data: { status: 'ARCHIVED', archivedAt: new Date(), archivedById: actorId, archivedFromStatus: null },
    })
    await expect(transaction((tx) => assets.restoreAsset(tx, {
      id: legacy.id, version: legacy.version, actorId,
    }))).rejects.toMatchObject({ code: 'ASSET_RESTORE_STATUS_UNKNOWN' })
  })

  it('rejects wrong-tenant folder, product, and upload links without leaking rows', async () => {
    const otherFolder = await admin.assetFolder.create({ data: {
      tenantId: otherTenantId, name: 'Other folder', normalizedName: 'other folder',
      createdById: actorId, updatedById: actorId,
    } })
    const otherProduct = await seedProduct(otherTenantId)
    const otherUpload = await seedCompletedUpload(otherTenantId)

    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', folderId: otherFolder.id, title: 'Hidden folder', body: 'No',
    }))).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' })
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', productId: otherProduct.id, title: 'Hidden product', body: 'No',
    }))).rejects.toMatchObject({ code: 'ASSET_PRODUCT_NOT_FOUND' })
    await expect(transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'DOCUMENT', uploadId: otherUpload, title: 'Hidden upload',
    }))).rejects.toMatchObject({ code: 'ASSET_UPLOAD_NOT_FOUND' })
  })

  it('paginates assets and versions with stable validated cursors', async () => {
    const first = await createTextAsset('Page first')
    const second = await createTextAsset('Page second')
    await admin.$executeRaw`
      UPDATE content_assets SET updated_at = '2099-01-01T00:00:00.123456Z'::timestamptz
      WHERE id IN (${first.id}::uuid, ${second.id}::uuid)
    `
    const page = await transaction((tx) => assets.listAssets(tx, { limit: 1 }))
    const next = await transaction((tx) => assets.listAssets(tx, { limit: 1, cursor: page.nextCursor! }))
    expect(new Set([...page.items, ...next.items].map(({ id }) => id))).toEqual(new Set([first.id, second.id]))
    await expect(transaction((tx) => assets.listAssets(tx, {
      limit: 1, cursor: Buffer.from('{"updatedAt":"bad","id":"bad"}').toString('base64url'),
    }))).rejects.toThrow('INVALID_CURSOR')

    const oldVersionMatch = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', title: 'Current filter one', body: 'Version one',
      channel: 'EMAIL', market: 'US',
    }))
    const currentMatch = await transaction((tx) => assets.reviseAsset(tx, {
      id: oldVersionMatch.id, version: oldVersionMatch.version, actorId,
      body: 'Version two', channel: 'LINKEDIN', market: 'EU',
    }))
    const secondCurrentMatch = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', title: 'Current filter two', body: 'Current body',
      channel: 'LINKEDIN', market: 'EU',
    }))
    await admin.$executeRaw`
      UPDATE content_assets SET updated_at = '2099-02-01T00:00:00.123456Z'::timestamptz
      WHERE id IN (${currentMatch.id}::uuid, ${secondCurrentMatch.id}::uuid)
    `
    const filteredFirst = await transaction((tx) => assets.listAssets(tx, {
      limit: 1, channel: 'LINKEDIN', market: 'EU',
    }))
    const filteredSecond = await transaction((tx) => assets.listAssets(tx, {
      limit: 1, cursor: filteredFirst.nextCursor!, channel: 'LINKEDIN', market: 'EU',
    }))
    expect(new Set([...filteredFirst.items, ...filteredSecond.items].map(({ id }) => id)))
      .toEqual(new Set([currentMatch.id, secondCurrentMatch.id]))
    const staleVersionFilter = await transaction((tx) => assets.listAssets(tx, {
      limit: 20, channel: 'EMAIL', market: 'US',
    }))
    expect(staleVersionFilter.items.map(({ id }) => id)).not.toContain(currentMatch.id)
    await expect(transaction((tx) => assets.listAssets(tx, {
      limit: 1, cursor: filteredFirst.nextCursor!, channel: 'EMAIL', market: 'US',
    }))).rejects.toThrow('INVALID_CURSOR')
  })

  it('paginates folders stably inside the requested parent and archive filter', async () => {
    const parent = await createFolder('Folder page parent')
    const first = await createFolder('Folder page first', parent.id)
    const second = await createFolder('Folder page second', parent.id)
    const archived = await createFolder('Folder page archived', parent.id)
    await transaction((tx) => assets.archiveFolder(tx, {
      id: archived.id, version: archived.version, actorId,
    }))
    await admin.$executeRaw`
      UPDATE asset_folders SET created_at = '2099-03-01T00:00:00.123456Z'::timestamptz
      WHERE id IN (${first.id}::uuid, ${second.id}::uuid)
    `

    const page = await transaction((tx) => assets.listFolders(tx, {
      parentId: parent.id, includeArchived: false, limit: 1,
    }))
    const next = await transaction((tx) => assets.listFolders(tx, {
      parentId: parent.id, includeArchived: false, limit: 1, cursor: page.nextCursor!,
    }))
    expect(new Set([...page.items, ...next.items].map(({ id }) => id))).toEqual(new Set([first.id, second.id]))
    const withArchived = await transaction((tx) => assets.listFolders(tx, {
      parentId: parent.id, includeArchived: true, limit: 10,
    }))
    expect(withArchived.items.map(({ id }) => id)).toContain(archived.id)
    await expect(transaction((tx) => assets.listFolders(tx, {
      parentId: null, includeArchived: false, limit: 1, cursor: page.nextCursor!,
    }))).rejects.toThrow('INVALID_CURSOR')
  })

  it('keeps immutable optimistic brand profile history', async () => {
    expect(await transaction((tx) => brands.getCurrent(tx))).toBeNull()
    const initial = await transaction((tx) => brands.revise(tx, {
      tenantId, actorId, version: 0, name: 'Aivoya', voice: 'Precise and direct',
      forbiddenClaims: ['guaranteed'], requiredDisclaimers: ['Subject to validation'],
      companyFacts: { founded: 2024 },
    }))
    expect(initial).toMatchObject({
      name: 'Aivoya', version: 1, currentVersion: { versionNumber: 1, voice: 'Precise and direct' },
    })
    const revised = await transaction((tx) => brands.revise(tx, {
      tenantId, actorId, version: initial.version, voice: 'Technical and measured',
      forbiddenClaims: ['always'], requiredDisclaimers: [], companyFacts: { founded: 2024 },
    }))
    expect(revised).toMatchObject({ version: 2, currentVersion: { versionNumber: 2 } })
    await expect(transaction((tx) => brands.revise(tx, {
      tenantId, actorId, version: 1, voice: 'Stale', forbiddenClaims: [],
      requiredDisclaimers: [], companyFacts: {},
    }))).rejects.toMatchObject({ code: 'BRAND_PROFILE_VERSION_CONFLICT' })
    await expect(admin.brandProfileVersion.update({
      where: { id: initial.currentVersion.id }, data: { voice: 'mutated' },
    })).rejects.toThrow('brand_profile_versions is append-only')
  })

  it('selects only current ACTIVE evidence-backed generation knowledge in deterministic order', async () => {
    const product = await seedProduct(tenantId)
    const active = await seedKnowledge(product.id, 'FACTS', 'ACTIVE', 'Active fact', true)
    await seedKnowledge(product.id, 'ADVANTAGES', 'DOUBTED', 'Doubted advantage', true)
    await seedKnowledge(product.id, 'BENEFITS', 'DELETED', 'Deleted benefit', true)
    await seedKnowledge(product.id, 'LIMITS', 'ACTIVE', 'No evidence', false)

    const selected = await transaction((tx) => assets.selectGenerationKnowledge(tx, product.id))
    expect(selected).toHaveLength(1)
    expect(selected[0]).toMatchObject({
      id: active.entryId, status: 'ACTIVE', dimension: 'FACTS',
      currentVersion: { id: active.versionId, title: 'Active fact', evidence: [{ excerpt: 'Source excerpt' }] },
    })
  })

  it('commits generated COPY provenance exactly once for new and targeted assets', async () => {
    const product = await seedProduct(tenantId)
    const firstGeneration = await seedGeneration(product.id)
    const created = await generationTransaction((tx) => assets.commitGeneratedText(tx, {
      tenantId,
      actorId,
      generationRecordId: firstGeneration.id,
      productId: product.id,
      folderId: null,
      title: 'Generated value proposition',
      body: 'Evidence-bound generated body',
      language: 'en',
      channel: 'GENERAL',
      market: 'US',
      targetRole: 'Engineer',
    }))
    expect(created).toMatchObject({
      created: true,
      asset: { kind: 'COPY', status: 'DRAFT', productId: product.id, currentVersionNumber: 1 },
      version: { versionNumber: 1, generationRecordId: firstGeneration.id },
    })

    const replay = await generationTransaction((tx) => assets.commitGeneratedText(tx, {
      tenantId,
      actorId,
      generationRecordId: firstGeneration.id,
      productId: product.id,
      folderId: null,
      title: 'Must not replace the first title',
      body: 'Must not create another version',
      language: 'en',
      channel: 'GENERAL',
      market: 'US',
      targetRole: 'Engineer',
    }))
    expect(replay).toMatchObject({ created: false, asset: { id: created.asset.id }, version: { versionNumber: 1 } })
    await expect(admin.contentAssetVersion.count({ where: { generationRecordId: firstGeneration.id } }))
      .resolves.toBe(1)

    const target = await transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, productId: product.id, kind: 'COPY', title: 'Target', body: 'Version one',
    }))
    const secondGeneration = await seedGeneration(product.id)
    const revised = await generationTransaction((tx) => assets.commitGeneratedText(tx, {
      tenantId,
      actorId,
      generationRecordId: secondGeneration.id,
      productId: product.id,
      targetAssetId: target.id,
      targetAssetVersion: target.version,
      title: 'Ignored for targeted revision',
      body: 'Generated version two',
      language: 'en',
      channel: 'GENERAL',
      market: 'US',
      targetRole: 'Engineer',
    }))
    expect(revised).toMatchObject({
      created: true,
      asset: { id: target.id, currentVersionNumber: 2, version: 2 },
      version: { versionNumber: 2, generationRecordId: secondGeneration.id, body: 'Generated version two' },
    })
    const staleGeneration = await seedGeneration(product.id)
    await expect(generationTransaction((tx) => assets.commitGeneratedText(tx, {
      tenantId,
      actorId,
      generationRecordId: staleGeneration.id,
      productId: product.id,
      targetAssetId: target.id,
      targetAssetVersion: target.version,
      title: 'Stale',
      body: 'Stale body',
      language: 'en',
      channel: 'GENERAL',
      market: 'US',
      targetRole: 'Engineer',
    }))).rejects.toMatchObject({ code: 'ASSET_VERSION_CONFLICT' })
  })

  it('rejects generated assets whose generation has no frozen provenance inputs', async () => {
    const product = await seedProduct(tenantId)
    const generation = await seedGeneration(product.id, false)

    await expect(generationTransaction((tx) => assets.commitGeneratedText(tx, {
      tenantId,
      actorId,
      generationRecordId: generation.id,
      productId: product.id,
      title: 'Unfrozen generation',
      body: 'Must not be persisted without provenance.',
      language: 'en',
      channel: 'GENERAL',
      market: 'US',
      targetRole: 'Engineer',
    }))).rejects.toMatchObject({ code: 'ASSET_INVALID' })
    await expect(admin.contentAssetVersion.count({ where: { generationRecordId: generation.id } }))
      .resolves.toBe(0)

    const otherProduct = await seedProduct(otherTenantId)
    const otherGeneration = await seedGeneration(otherProduct.id, true, otherTenantId)
    await expect(generationTransaction((tx) => assets.commitGeneratedText(tx, {
      tenantId,
      actorId,
      generationRecordId: otherGeneration.id,
      productId: product.id,
      title: 'Cross-tenant generation',
      body: 'Must not be persisted for another tenant.',
      language: 'en',
      channel: 'GENERAL',
      market: 'US',
      targetRole: 'Engineer',
    }))).rejects.toMatchObject({ code: 'ASSET_INVALID' })
  })

  it('lets only the worker lock active same-tenant generation links through the definer function', async () => {
    const product = await seedProduct(tenantId)
    const folder = await createFolder('Worker locked folder')
    const otherProduct = await seedProduct(otherTenantId)
    const otherFolder = await admin.assetFolder.create({ data: {
      tenantId: otherTenantId,
      name: 'Other locked folder',
      normalizedName: 'other locked folder',
      createdById: actorId,
      updatedById: actorId,
    } })

    await expect(workerTransaction({ tenantId, actorId, requestId: randomUUID() }, (tx) => tx.$queryRaw`
      SELECT * FROM app_private.lock_generation_asset_links(${product.id}::uuid, ${folder.id}::uuid)
    `)).resolves.toEqual([{ productStatus: 'ACTIVE', folderStatus: 'ACTIVE' }])
    await expect(workerTransaction({ tenantId, actorId, requestId: randomUUID() }, (tx) => tx.$queryRaw`
      SELECT * FROM app_private.lock_generation_asset_links(${otherProduct.id}::uuid, ${otherFolder.id}::uuid)
    `)).resolves.toEqual([{ productStatus: null, folderStatus: null }])
    await expect(transaction((tx) => tx.$queryRaw`
      SELECT * FROM app_private.lock_generation_asset_links(${product.id}::uuid, ${folder.id}::uuid)
    `)).rejects.toThrow(/permission denied/i)
  })

  it('holds generated-link locks until commit so folder archival revalidates after waiting', async () => {
    const product = await seedProduct(tenantId)
    const folder = await createFolder('Generated lock archive folder')
    let locked!: () => void
    const lockedSignal = new Promise<void>((resolve) => { locked = resolve })
    let release!: () => void
    const releaseSignal = new Promise<void>((resolve) => { release = resolve })
    let workerLockError: unknown
    const workerLock = workerTransaction(
      { tenantId, actorId, requestId: randomUUID() },
      async (tx) => {
        await tx.$queryRaw`
          SELECT * FROM app_private.lock_generation_asset_links(${product.id}::uuid, ${folder.id}::uuid)
        `
        locked()
        await releaseSignal
      },
    ).catch((error: unknown) => {
      workerLockError = error
      locked()
    })
    await lockedSignal
    if (workerLockError) {
      throw workerLockError
    }
    let archiveFinished = false
    const archival = transaction(async (tx) => {
      const archived = await assets.archiveFolder(tx, { id: folder.id, version: folder.version, actorId })
      archiveFinished = true
      return archived
    })
    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(archiveFinished).toBe(false)
    release()
    await workerLock
    await expect(archival).resolves.toMatchObject({ status: 'ARCHIVED' })
  })

  it('holds generation knowledge current pointers against concurrent doubt until selection commits', async () => {
    const product = await seedProduct(tenantId)
    const active = await seedKnowledge(product.id, 'FACTS', 'ACTIVE', 'Locked fact', true)
    let selected!: () => void
    const selectedSignal = new Promise<void>((resolve) => { selected = resolve })
    let release!: () => void
    const releaseSelection = new Promise<void>((resolve) => { release = resolve })

    const selection = transaction(async (tx) => {
      const rows = await assets.selectGenerationKnowledge(tx, product.id)
      selected()
      await releaseSelection
      return rows
    })
    await Promise.race([selectedSignal, selection.then(() => undefined)])

    let attempting!: () => void
    const attemptingSignal = new Promise<void>((resolve) => { attempting = resolve })
    let doubtFinished = false
    const doubt = transaction(async (tx) => {
      attempting()
      await tx.knowledgeEntry.update({
        where: { id: active.entryId },
        data: { status: 'DOUBTED', version: { increment: 1 }, updatedById: actorId },
      })
      doubtFinished = true
    })
    await attemptingSignal
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(doubtFinished).toBe(false)

    release()
    const frozen = await selection
    await doubt
    expect(frozen).toHaveLength(1)
    expect(frozen[0]).toMatchObject({ id: active.entryId, status: 'ACTIVE' })
    await expect(admin.knowledgeEntry.findUniqueOrThrow({ where: { id: active.entryId } }))
      .resolves.toMatchObject({ status: 'DOUBTED' })
  })

  it('locks product before folder when creating a linked asset', async () => {
    const product = await seedProduct(tenantId)
    const folder = await createFolder('Lock order folder')
    let productLocked!: () => void
    const productLockedSignal = new Promise<void>((resolve) => { productLocked = resolve })
    let releaseProduct!: () => void
    const releaseProductSignal = new Promise<void>((resolve) => { releaseProduct = resolve })
    const blocker = transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id}::uuid FOR UPDATE`
      productLocked()
      await releaseProductSignal
    })
    await productLockedSignal
    const creation = transaction((tx) => assets.createAsset(tx, {
      tenantId,
      actorId,
      productId: product.id,
      folderId: folder.id,
      kind: 'COPY',
      title: 'Lock ordered asset',
      body: 'Product must be acquired before folder.',
    }))
    await new Promise((resolve) => setTimeout(resolve, 75))

    try {
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM asset_folders WHERE id = ${folder.id}::uuid FOR UPDATE NOWAIT
      `)).resolves.toHaveLength(1)
    } finally {
      releaseProduct()
      await blocker
    }
    await expect(creation).resolves.toMatchObject({ productId: product.id, folderId: folder.id })
  })

  it('locks the destination folder before the asset when revising its folder', async () => {
    const destination = await createFolder('Revision lock destination')
    const asset = await createTextAsset('Revision lock asset')
    let folderLocked!: () => void
    const folderLockedSignal = new Promise<void>((resolve) => { folderLocked = resolve })
    let releaseFolder!: () => void
    const releaseFolderSignal = new Promise<void>((resolve) => { releaseFolder = resolve })
    const blocker = transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM asset_folders WHERE id = ${destination.id}::uuid FOR UPDATE`
      folderLocked()
      await releaseFolderSignal
    })
    await folderLockedSignal
    const revision = transaction((tx) => assets.reviseAsset(tx, {
      id: asset.id,
      version: asset.version,
      actorId,
      folderId: destination.id,
    }))
    await new Promise((resolve) => setTimeout(resolve, 75))

    try {
      await expect(admin.$transaction((tx) => tx.$queryRaw`
        SELECT id FROM content_assets WHERE id = ${asset.id}::uuid FOR UPDATE NOWAIT
      `)).resolves.toHaveLength(1)
    } finally {
      releaseFolder()
      await blocker
    }
    await expect(revision).resolves.toMatchObject({ id: asset.id, folderId: destination.id })
  })

  async function createFolder(name: string, parentId: string | null = null) {
    return transaction((tx) => assets.createFolder(tx, { tenantId, actorId, name, parentId }))
  }

  async function createTextAsset(title: string) {
    return transaction((tx) => assets.createAsset(tx, {
      tenantId, actorId, kind: 'COPY', title, body: `${title} body`,
    }))
  }

  async function seedProduct(forTenantId: string) {
    return admin.product.create({ data: {
      tenantId: forTenantId, name: `Product ${randomUUID()}`, createdById: actorId, updatedById: actorId,
    } })
  }

  async function seedGeneration(
    productId: string,
    withInputs = true,
    forTenantId = tenantId,
  ) {
    const job = await admin.backgroundJob.create({ data: {
      tenantId: forTenantId,
      type: 'content.generate-text.v1',
      businessKey: `asset-generation:${randomUUID()}`,
      status: 'RUNNING',
      attemptCount: 1,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { generationRecordId: randomUUID() },
    } })
    const generation = await admin.generationRecord.create({ data: {
      tenantId: forTenantId,
      backgroundJobId: job.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'd'.repeat(64),
      requestSnapshot: {
        productId,
        purpose: 'VALUE_PROPOSITION',
        channel: 'GENERAL',
        market: 'US',
        language: 'en',
        targetRole: 'Engineer',
        tone: 'Direct',
      },
      reservedUnits: 1n,
      createdById: actorId,
    } })
    if (withInputs) {
      const entry = await admin.knowledgeEntry.create({ data: {
        tenantId: forTenantId, productId, dimension: 'FACTS', currentVersionNumber: 1,
        createdById: actorId, updatedById: actorId,
      } })
      const version = await admin.knowledgeVersion.create({ data: {
        tenantId: forTenantId, entryId: entry.id, versionNumber: 1, title: 'Frozen provenance',
        body: 'Frozen provenance body', confidence: 90, origin: 'HUMAN_REVISED', createdById: actorId,
      } })
      await admin.generationInput.create({ data: {
        tenantId: forTenantId,
        generationRecordId: generation.id,
        knowledgeVersionId: version.id,
        ordinal: 0,
      } })
    }
    return generation
  }

  function workerTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }

  async function seedCompletedUpload(forTenantId: string): Promise<string> {
    return (await admin.fileUpload.create({ data: {
      tenantId: forTenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${forTenantId}/uploads/${randomUUID()}/manual.pdf`, originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf',
      verifiedSize: 10n, sha256: 'a'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: actorId,
    } })).id
  }

  async function seedIncompleteUpload(forTenantId: string): Promise<string> {
    return (await admin.fileUpload.create({ data: {
      tenantId: forTenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${forTenantId}/uploads/${randomUUID()}/pending.pdf`, originalName: 'pending.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, status: 'INITIATED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), createdById: actorId,
    } })).id
  }

  async function seedKnowledge(
    productId: string,
    dimension: 'FACTS' | 'ADVANTAGES' | 'BENEFITS' | 'LIMITS',
    status: 'ACTIVE' | 'DOUBTED' | 'DELETED',
    title: string,
    withEvidence: boolean,
  ) {
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId, dimension, status, currentVersionNumber: 1,
      deletedAt: status === 'DELETED' ? new Date() : null,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title, body: `${title} body`, confidence: 90,
      origin: 'HUMAN_REVISED', createdById: actorId,
    } })
    if (withEvidence) {
      const uploadId = await seedCompletedUpload(tenantId)
      const productFile = await admin.productFile.create({ data: {
        tenantId, productId, uploadId, objectKey: `tenants/${tenantId}/knowledge/${randomUUID()}`,
        originalName: 'source.pdf', mimeType: 'application/pdf', size: 10n, sha256: 'b'.repeat(64),
        kind: 'DOCUMENT', status: 'PARSED', createdById: actorId,
      } })
      await admin.knowledgeEvidence.create({ data: {
        tenantId, knowledgeVersionId: version.id, productFileId: productFile.id,
        locatorType: 'PAGE', pageNumber: 1, excerpt: 'Source excerpt', excerptSha256: 'c'.repeat(64),
        confidence: 90,
      } })
    }
    return { entryId: entry.id, versionId: version.id }
  }
})
