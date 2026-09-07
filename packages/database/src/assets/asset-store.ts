import { randomUUID } from 'node:crypto'

import { deriveAssetGenerationTruth } from '@aivoya/contracts/content-asset-generation-truth'
import { Prisma } from '../generated/prisma/client.js'
import { UploadStore, UploadStoreError } from '../uploads/upload-store.js'

export type AssetStoreErrorCode =
  | 'FOLDER_NOT_FOUND'
  | 'FOLDER_NOT_EMPTY'
  | 'FOLDER_DEPTH_EXCEEDED'
  | 'FOLDER_CYCLE'
  | 'FOLDER_VERSION_CONFLICT'
  | 'FOLDER_NAME_CONFLICT'
  | 'FOLDER_INVALID'
  | 'ASSET_NOT_FOUND'
  | 'ASSET_PRODUCT_NOT_FOUND'
  | 'ASSET_UPLOAD_NOT_FOUND'
  | 'ASSET_UPLOAD_STATE_CONFLICT'
  | 'ASSET_UPLOAD_ALREADY_CONSUMED'
  | 'ASSET_VERSION_CONFLICT'
  | 'ASSET_NOT_APPROVABLE'
  | 'ASSET_NOT_ARCHIVED'
  | 'ASSET_RESTORE_STATUS_UNKNOWN'
  | 'ASSET_INVALID'

export class AssetStoreError extends Error {
  constructor(readonly code: AssetStoreErrorCode) {
    super(code)
    this.name = 'AssetStoreError'
  }
}

type AssetKind = 'COPY' | 'IMAGE' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN' | 'DOCUMENT'
type AssetStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ARCHIVED'
type AssetChannel = 'EMAIL' | 'LINKEDIN' | 'WHATSAPP' | 'LANDING_PAGE' | 'GENERAL'

export interface CreateFolderInput {
  readonly tenantId: string
  readonly actorId: string
  readonly name: string
  readonly parentId?: string | null
}

export interface CreateAssetInput {
  readonly tenantId: string
  readonly actorId: string
  readonly folderId?: string | null
  readonly productId?: string | null
  readonly kind: AssetKind
  readonly uploadId?: string
  readonly title: string
  readonly body?: string
  readonly language?: string
  readonly channel?: AssetChannel
  readonly market?: string
  readonly targetRole?: string
}

export interface ReviseAssetInput {
  readonly id: string
  readonly version: number
  readonly actorId: string
  readonly folderId?: string | null
  readonly title?: string
  readonly body?: string
  readonly language?: string
  readonly channel?: AssetChannel
  readonly market?: string
  readonly targetRole?: string
  readonly changeNote?: string
}

export interface CommitGeneratedTextInput {
  readonly tenantId: string
  readonly actorId: string
  readonly generationRecordId: string
  readonly productId: string
  readonly folderId?: string | null
  readonly targetAssetId?: string
  readonly targetAssetVersion?: number
  readonly title: string
  readonly body: string
  readonly language: string
  readonly channel: AssetChannel
  readonly market: string
  readonly targetRole: string
}

export class AssetStore {
  constructor(private readonly uploads = new UploadStore()) {}

  async createFolder(tx: Prisma.TransactionClient, input: CreateFolderInput) {
    const name = cleanFolderName(input.name)
    const parentId = input.parentId ?? null
    if (parentId) {
      const parentDepth = await this.folderDepth(tx, parentId, true)
      if (parentDepth >= 5) throw new AssetStoreError('FOLDER_DEPTH_EXCEEDED')
    }
    // Covers the NULL-root case as well as ordinary siblings and makes the
    // read/check/write sequence deterministic under concurrent creation.
    await tx.$queryRaw`
      SELECT 1 AS locked
      FROM pg_advisory_xact_lock(hashtextextended(
        ${`${input.tenantId}:${parentId ?? 'root'}:${normalizeName(name)}`}, 0
      ))
    `
    try {
      return await tx.assetFolder.create({ data: {
        tenantId: input.tenantId,
        parentId,
        name,
        normalizedName: normalizeName(name),
        createdById: input.actorId,
        updatedById: input.actorId,
      } })
    } catch (error) {
      if (isUniqueViolation(error)) throw new AssetStoreError('FOLDER_NAME_CONFLICT')
      throw error
    }
  }

  getFolder(tx: Prisma.TransactionClient, id: string) {
    return tx.assetFolder.findUnique({ where: { id } })
  }

  async listFolders(tx: Prisma.TransactionClient, input: {
    limit: number
    cursor?: string
    parentId?: string | null
    includeArchived?: boolean
  }) {
    validateLimit(input.limit)
    const cursor = input.cursor ? decodeDateCursor(input.cursor, 'createdAt') : undefined
    const where: Prisma.AssetFolderWhereInput = {
      ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
      ...(input.includeArchived ? {} : { status: 'ACTIVE' }),
    }
    if (cursor) {
      const anchor = await tx.assetFolder.findFirst({
        where: { ...where, id: cursor.id }, select: { createdAt: true },
      })
      if (!anchor || anchor.createdAt.toISOString() !== cursor.date.toISOString()) invalidCursor()
    }
    const rows = await tx.assetFolder.findMany({
      where,
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
    })
    const hasMore = rows.length > input.limit
    const items = hasMore ? rows.slice(0, input.limit) : rows
    const last = items.at(-1)
    return {
      items,
      nextCursor: hasMore && last ? encodeDateCursor('createdAt', last.createdAt, last.id) : null,
    }
  }

  async renameFolder(
    tx: Prisma.TransactionClient,
    id: string,
    name: string,
    version: number,
    actorId: string,
  ) {
    const cleaned = cleanFolderName(name)
    try {
      const result = await tx.assetFolder.updateMany({
        where: { id, version, status: 'ACTIVE' },
        data: {
          name: cleaned,
          normalizedName: normalizeName(cleaned),
          updatedById: actorId,
          version: { increment: 1 },
        },
      })
      if (result.count !== 1) await this.throwFolderConflict(tx, id)
      return tx.assetFolder.findUniqueOrThrow({ where: { id } })
    } catch (error) {
      if (isUniqueViolation(error)) throw new AssetStoreError('FOLDER_NAME_CONFLICT')
      throw error
    }
  }

  async moveFolder(
    tx: Prisma.TransactionClient,
    id: string,
    parentId: string | null,
    version: number,
    actorId: string,
  ) {
    const folder = await this.lockFolder(tx, id)
    if (!folder) throw new AssetStoreError('FOLDER_NOT_FOUND')
    if (folder.status !== 'ACTIVE' || folder.version !== version) {
      throw new AssetStoreError('FOLDER_VERSION_CONFLICT')
    }
    if (parentId === id) throw new AssetStoreError('FOLDER_CYCLE')

    let parentDepth = 0
    if (parentId) {
      const ancestors = await this.folderAncestors(tx, parentId)
      if (ancestors.length === 0 || ancestors.some(({ status }) => status !== 'ACTIVE')) {
        throw new AssetStoreError('FOLDER_NOT_FOUND')
      }
      if (ancestors.some(({ id: ancestorId }) => ancestorId === id)) {
        throw new AssetStoreError('FOLDER_CYCLE')
      }
      parentDepth = ancestors.length
    }
    const subtreeHeight = await this.lockSubtreeAndHeight(tx, id)
    if (parentDepth + subtreeHeight > 5) throw new AssetStoreError('FOLDER_DEPTH_EXCEEDED')

    try {
      const result = await tx.assetFolder.updateMany({
        where: { id, version, status: 'ACTIVE' },
        data: { parentId, updatedById: actorId, version: { increment: 1 } },
      })
      if (result.count !== 1) throw new AssetStoreError('FOLDER_VERSION_CONFLICT')
      return tx.assetFolder.findUniqueOrThrow({ where: { id } })
    } catch (error) {
      if (isUniqueViolation(error)) throw new AssetStoreError('FOLDER_NAME_CONFLICT')
      throw error
    }
  }

  async updateFolder(tx: Prisma.TransactionClient, input: {
    id: string
    version: number
    actorId: string
    name?: string
    parentId?: string | null
  }) {
    const folder = await this.lockFolder(tx, input.id)
    if (!folder) throw new AssetStoreError('FOLDER_NOT_FOUND')
    if (folder.status !== 'ACTIVE' || folder.version !== input.version) {
      throw new AssetStoreError('FOLDER_VERSION_CONFLICT')
    }
    if (input.name === undefined && input.parentId === undefined) throw new AssetStoreError('ASSET_INVALID')
    if (input.parentId !== undefined) await this.validateFolderMove(tx, input.id, input.parentId)
    const name = input.name === undefined ? undefined : cleanFolderName(input.name)
    try {
      const result = await tx.assetFolder.updateMany({
        where: { id: input.id, version: input.version, status: 'ACTIVE' },
        data: {
          ...(name === undefined ? {} : { name, normalizedName: normalizeName(name) }),
          ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
          updatedById: input.actorId,
          version: { increment: 1 },
        },
      })
      if (result.count !== 1) throw new AssetStoreError('FOLDER_VERSION_CONFLICT')
      return tx.assetFolder.findUniqueOrThrow({ where: { id: input.id } })
    } catch (error) {
      if (isUniqueViolation(error)) throw new AssetStoreError('FOLDER_NAME_CONFLICT')
      throw error
    }
  }

  async archiveFolder(tx: Prisma.TransactionClient, input: {
    id: string
    version: number
    actorId: string
  }) {
    const folder = await this.lockFolder(tx, input.id)
    if (!folder) throw new AssetStoreError('FOLDER_NOT_FOUND')
    if (folder.status !== 'ACTIVE' || folder.version !== input.version) {
      throw new AssetStoreError('FOLDER_VERSION_CONFLICT')
    }
    const [children, content] = await Promise.all([
      tx.assetFolder.count({ where: { parentId: input.id, status: 'ACTIVE' } }),
      tx.contentAsset.count({ where: { folderId: input.id, status: { not: 'ARCHIVED' } } }),
    ])
    if (children > 0 || content > 0) throw new AssetStoreError('FOLDER_NOT_EMPTY')
    await tx.assetFolder.update({ where: { id: input.id }, data: {
      status: 'ARCHIVED', updatedById: input.actorId, version: { increment: 1 },
    } })
    return tx.assetFolder.findUniqueOrThrow({ where: { id: input.id } })
  }

  async createAsset(tx: Prisma.TransactionClient, input: CreateAssetInput) {
    const title = cleanRequired(input.title)
    const hasText = input.body !== undefined
    const hasUpload = input.uploadId !== undefined
    if (hasText === hasUpload || (hasText && !input.body!.trim())) {
      throw new AssetStoreError('ASSET_INVALID')
    }
    validateAssetSource(input.kind, hasText, hasUpload)
    validateAssetFields(input)
    await this.validateAssetLinks(tx, input.folderId, input.productId)

    const assetId = randomUUID()
    const versionId = randomUUID()
    let binary: {
      uploadId: string
      objectKey: string
      mimeType: string
      size: bigint
      sha256: string
    } | undefined
    if (input.uploadId) {
      const upload = await this.uploads.get(tx, input.uploadId)
      if (!upload) throw new AssetStoreError('ASSET_UPLOAD_NOT_FOUND')
      if (upload.consumedAt) throw new AssetStoreError('ASSET_UPLOAD_ALREADY_CONSUMED')
      if (upload.status !== 'COMPLETED' || !upload.detectedMimeType || upload.verifiedSize === null || !upload.sha256) {
        throw new AssetStoreError('ASSET_UPLOAD_STATE_CONFLICT')
      }
      if (!mimeMatchesKind(input.kind, upload.detectedMimeType)) {
        throw new AssetStoreError('ASSET_INVALID')
      }
      try {
        await this.uploads.consume(tx, upload.id, {
          consumerType: 'CONTENT_ASSET_VERSION', consumerId: versionId, consumedAt: new Date(),
        })
      } catch (error) {
        if (error instanceof UploadStoreError) throw new AssetStoreError('ASSET_UPLOAD_ALREADY_CONSUMED')
        throw error
      }
      binary = {
        uploadId: upload.id,
        objectKey: upload.objectKey,
        mimeType: upload.detectedMimeType,
        size: upload.verifiedSize,
        sha256: upload.sha256,
      }
    }

    const asset = await tx.contentAsset.create({ data: {
      id: assetId,
      tenantId: input.tenantId,
      folderId: input.folderId ?? null,
      productId: input.productId ?? null,
      kind: input.kind,
      currentVersionNumber: 1,
      createdById: input.actorId,
      updatedById: input.actorId,
    } })
    await tx.contentAssetVersion.create({ data: {
      id: versionId,
      tenantId: input.tenantId,
      assetId,
      versionNumber: 1,
      title,
      body: input.body?.trim() ?? null,
      language: cleanOptional(input.language),
      channel: input.channel ?? null,
      market: cleanOptional(input.market),
      targetRole: cleanOptional(input.targetRole),
      ...(binary ?? {}),
      createdById: input.actorId,
    } })
    return this.get(tx, asset.id).then((result) => result ?? invalidAsset())
  }

  async commitGeneratedText(tx: Prisma.TransactionClient, input: CommitGeneratedTextInput) {
    validateAssetFields(input)
    const title = cleanRequired(input.title)
    const body = input.body.trim()
    if (!body || (input.targetAssetId === undefined) !== (input.targetAssetVersion === undefined)) {
      throw new AssetStoreError('ASSET_INVALID')
    }

    const generation = await tx.generationRecord.findFirst({
      where: {
        id: input.generationRecordId,
        tenantId: input.tenantId,
      },
      select: {
        id: true,
        _count: { select: { inputs: true } },
      },
    })
    if (!generation || generation._count.inputs === 0) {
      throw new AssetStoreError('ASSET_INVALID')
    }

    const existing = await tx.contentAssetVersion.findUnique({
      where: { tenantId_generationRecordId: {
        tenantId: input.tenantId,
        generationRecordId: input.generationRecordId,
      } },
    })
    if (existing) {
      const asset = await this.get(tx, existing.assetId)
      if (!asset || asset.productId !== input.productId || existing.body === null) {
        throw new AssetStoreError('ASSET_INVALID')
      }
      return { created: false as const, asset, version: existing }
    }

    if (input.targetAssetId !== undefined) {
      await this.validateGeneratedAssetLinks(tx, undefined, input.productId)
      const asset = await this.lockAsset(tx, input.targetAssetId)
      if (!asset || asset.kind !== 'COPY' || asset.status === 'ARCHIVED'
        || asset.productId !== input.productId) {
        throw new AssetStoreError('ASSET_NOT_FOUND')
      }
      if (asset.version !== input.targetAssetVersion) {
        throw new AssetStoreError('ASSET_VERSION_CONFLICT')
      }
      const nextVersionNumber = asset.currentVersionNumber + 1
      const version = await tx.contentAssetVersion.create({ data: {
        tenantId: input.tenantId,
        assetId: asset.id,
        versionNumber: nextVersionNumber,
        title,
        body,
        language: cleanOptional(input.language),
        channel: input.channel,
        market: cleanOptional(input.market),
        targetRole: cleanOptional(input.targetRole),
        generationRecordId: input.generationRecordId,
        changeNote: 'AI-generated evidence-bound revision',
        createdById: input.actorId,
      } })
      const updated = await tx.contentAsset.updateMany({
        where: { id: asset.id, version: input.targetAssetVersion, status: { not: 'ARCHIVED' } },
        data: {
          currentVersionNumber: nextVersionNumber,
          ...(asset.status === 'APPROVED' ? { status: 'PENDING_REVIEW' as const } : {}),
          updatedById: input.actorId,
          version: { increment: 1 },
        },
      })
      if (updated.count !== 1) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
      const committed = await this.get(tx, asset.id)
      if (!committed) throw new AssetStoreError('ASSET_INVALID')
      return { created: true as const, asset: committed, version }
    }

    await this.validateGeneratedAssetLinks(tx, input.folderId, input.productId)
    const asset = await tx.contentAsset.create({ data: {
      tenantId: input.tenantId,
      folderId: input.folderId ?? null,
      productId: input.productId,
      kind: 'COPY',
      currentVersionNumber: 1,
      createdById: input.actorId,
      updatedById: input.actorId,
    } })
    const version = await tx.contentAssetVersion.create({ data: {
      tenantId: input.tenantId,
      assetId: asset.id,
      versionNumber: 1,
      title,
      body,
      language: cleanOptional(input.language),
      channel: input.channel,
      market: cleanOptional(input.market),
      targetRole: cleanOptional(input.targetRole),
      generationRecordId: input.generationRecordId,
      createdById: input.actorId,
    } })
    const committed = await this.get(tx, asset.id)
    if (!committed) throw new AssetStoreError('ASSET_INVALID')
    return { created: true as const, asset: committed, version }
  }

  async get(tx: Prisma.TransactionClient, id: string) {
    const asset = await tx.contentAsset.findUnique({ where: { id } })
    if (!asset || asset.currentVersionNumber < 1) return null
    const currentVersion = await tx.contentAssetVersion.findUnique({
      where: { tenantId_assetId_versionNumber: {
        tenantId: asset.tenantId,
        assetId: asset.id,
        versionNumber: asset.currentVersionNumber,
      } },
      include: {
        generationRecord: {
          select: {
            responseSnapshot: true,
            backgroundJob: {
              select: {
                contentAssetWorkflowRun: {
                  select: {
                    artifacts: {
                      where: { kind: 'GENERATED_IMAGE' },
                      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                      take: 1,
                      select: { id: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    })
    if (!currentVersion) throw new AssetStoreError('ASSET_INVALID')
    return {
      ...asset,
      currentVersion: {
        ...currentVersion,
        generatedImageArtifactId: currentVersion.generationRecord?.backgroundJob.contentAssetWorkflowRun?.artifacts[0]?.id ?? null,
        generationTruth: deriveAssetGenerationTruth(currentVersion.generationRecord?.responseSnapshot),
      },
    }
  }

  async listAssets(tx: Prisma.TransactionClient, input: {
    limit: number
    cursor?: string
    folderId?: string | null
    productId?: string
    kind?: AssetKind
    status?: AssetStatus
    channel?: AssetChannel
    market?: string
  }) {
    validateLimit(input.limit)
    const cursor = input.cursor ? decodeDateCursor(input.cursor, 'updatedAt') : undefined
    const filters = assetListFilters(input)
    if (cursor) {
      const [anchor] = await tx.$queryRaw<Array<{ updatedAt: Date }>>(Prisma.sql`
        SELECT asset.updated_at AS "updatedAt"
        FROM content_assets asset
        JOIN content_asset_versions current_version
          ON current_version.tenant_id = asset.tenant_id
         AND current_version.asset_id = asset.id
         AND current_version.version_number = asset.current_version_number
        WHERE ${Prisma.join([...filters, Prisma.sql`asset.id = ${cursor.id}::uuid`], ' AND ')}
      `)
      if (!anchor || anchor.updatedAt.toISOString() !== cursor.date.toISOString()) invalidCursor()
    }
    const pageFilters = cursor ? [...filters, Prisma.sql`(
      asset.updated_at < (SELECT cursor_asset.updated_at FROM content_assets cursor_asset
                          WHERE cursor_asset.id = ${cursor.id}::uuid)
      OR (
        asset.updated_at = (SELECT cursor_asset.updated_at FROM content_assets cursor_asset
                            WHERE cursor_asset.id = ${cursor.id}::uuid)
        AND asset.id < ${cursor.id}::uuid
      )
    )`] : filters
    const rows = await tx.$queryRaw<Array<{ id: string; updatedAt: Date }>>(Prisma.sql`
      SELECT asset.id, asset.updated_at AS "updatedAt"
      FROM content_assets asset
      JOIN content_asset_versions current_version
        ON current_version.tenant_id = asset.tenant_id
       AND current_version.asset_id = asset.id
       AND current_version.version_number = asset.current_version_number
      WHERE ${Prisma.join(pageFilters, ' AND ')}
      ORDER BY asset.updated_at DESC, asset.id DESC
      LIMIT ${input.limit + 1}
    `)
    const hasMore = rows.length > input.limit
    const selected = hasMore ? rows.slice(0, input.limit) : rows
    const items = await Promise.all(selected.map(({ id }) => this.get(tx, id)))
    const last = selected.at(-1)
    return {
      items: items.filter((item): item is NonNullable<typeof item> => item !== null),
      nextCursor: hasMore && last ? encodeDateCursor('updatedAt', last.updatedAt, last.id) : null,
    }
  }

  async reviseAsset(tx: Prisma.TransactionClient, input: ReviseAssetInput) {
    validateAssetFields(input)
    if (input.folderId !== undefined) await this.validateAssetLinks(tx, input.folderId, undefined)
    const asset = await this.lockAsset(tx, input.id)
    if (!asset) throw new AssetStoreError('ASSET_NOT_FOUND')
    if (asset.status === 'ARCHIVED') throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    if (asset.version !== input.version) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    if (input.body !== undefined && asset.kind !== 'COPY') throw new AssetStoreError('ASSET_INVALID')
    const current = await tx.contentAssetVersion.findUnique({
      where: { tenantId_assetId_versionNumber: {
        tenantId: asset.tenantId, assetId: asset.id, versionNumber: asset.currentVersionNumber,
      } },
    })
    if (!current) throw new AssetStoreError('ASSET_INVALID')

    const contentChanged = input.title !== undefined || input.body !== undefined
      || input.language !== undefined || input.channel !== undefined || input.market !== undefined
      || input.targetRole !== undefined || input.changeNote !== undefined
    let nextVersionNumber = asset.currentVersionNumber
    if (contentChanged) {
      const body = input.body === undefined ? current.body : input.body.trim()
      if (input.body !== undefined && !body) throw new AssetStoreError('ASSET_INVALID')
      nextVersionNumber += 1
      const becomesText = input.body !== undefined
      await tx.contentAssetVersion.create({ data: {
        tenantId: asset.tenantId,
        assetId: asset.id,
        versionNumber: nextVersionNumber,
        title: input.title === undefined ? current.title : cleanRequired(input.title),
        body,
        language: input.language === undefined ? current.language : cleanOptional(input.language),
        channel: input.channel === undefined ? current.channel : input.channel,
        market: input.market === undefined ? current.market : cleanOptional(input.market),
        targetRole: input.targetRole === undefined ? current.targetRole : cleanOptional(input.targetRole),
        ...(!becomesText && current.body === null ? {
          // Only the ingesting version owns the one-time upload. Later immutable
          // metadata revisions retain the verified object identity without
          // violating the unique upload-consumer relation.
          uploadId: null,
          objectKey: current.objectKey,
          mimeType: current.mimeType,
          size: current.size,
          sha256: current.sha256,
          durationMs: current.durationMs,
          width: current.width,
          height: current.height,
        } : {}),
        changeNote: cleanOptional(input.changeNote),
        createdById: input.actorId,
      } })
    }

    const result = await tx.contentAsset.updateMany({
      where: { id: input.id, version: input.version, status: { not: 'ARCHIVED' } },
      data: {
        ...(input.folderId === undefined ? {} : { folderId: input.folderId }),
        ...(contentChanged ? { currentVersionNumber: nextVersionNumber } : {}),
        ...(contentChanged && asset.status === 'APPROVED' ? { status: 'PENDING_REVIEW' as const } : {}),
        updatedById: input.actorId,
        version: { increment: 1 },
      },
    })
    if (result.count !== 1) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    return this.get(tx, asset.id).then((value) => value ?? invalidAsset())
  }

  async approveAsset(tx: Prisma.TransactionClient, input: { id: string; version: number; actorId: string }) {
    const asset = await this.lockAsset(tx, input.id)
    if (!asset) throw new AssetStoreError('ASSET_NOT_FOUND')
    if (asset.version !== input.version) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    if (asset.status !== 'DRAFT' && asset.status !== 'PENDING_REVIEW') {
      throw new AssetStoreError('ASSET_NOT_APPROVABLE')
    }
    const current = await tx.contentAssetVersion.findUnique({
      where: { tenantId_assetId_versionNumber: {
        tenantId: asset.tenantId, assetId: asset.id, versionNumber: asset.currentVersionNumber,
      } },
    })
    if (!current || !current.title.trim()
      || (current.body !== null ? !current.body.trim() : !current.objectKey)) {
      throw new AssetStoreError('ASSET_NOT_APPROVABLE')
    }
    await tx.contentAsset.update({ where: { id: asset.id }, data: {
      status: 'APPROVED', updatedById: input.actorId, version: { increment: 1 },
    } })
    return this.get(tx, asset.id).then((value) => value ?? invalidAsset())
  }

  async archiveAsset(tx: Prisma.TransactionClient, input: { id: string; version: number; actorId: string }) {
    const asset = await this.lockAsset(tx, input.id)
    if (!asset) throw new AssetStoreError('ASSET_NOT_FOUND')
    if (asset.status === 'ARCHIVED' || asset.version !== input.version) {
      throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    }
    const result = await tx.contentAsset.updateMany({
      where: { id: input.id, version: input.version, status: { not: 'ARCHIVED' } },
      data: {
        status: 'ARCHIVED',
        archivedAt: new Date(),
        archivedById: input.actorId,
        archivedFromStatus: asset.status,
        updatedById: input.actorId,
        version: { increment: 1 },
      },
    })
    if (result.count !== 1) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    return this.get(tx, input.id).then((value) => value ?? invalidAsset())
  }

  async restoreAsset(tx: Prisma.TransactionClient, input: { id: string; version: number; actorId: string }) {
    const asset = await this.lockAsset(tx, input.id)
    if (!asset) throw new AssetStoreError('ASSET_NOT_FOUND')
    if (asset.status !== 'ARCHIVED') throw new AssetStoreError('ASSET_NOT_ARCHIVED')
    if (asset.version !== input.version) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    if (asset.archivedFromStatus === null) throw new AssetStoreError('ASSET_RESTORE_STATUS_UNKNOWN')
    const restoredStatus = asset.archivedFromStatus
    const result = await tx.contentAsset.updateMany({
      where: { id: input.id, version: input.version, status: 'ARCHIVED' },
      data: {
        status: restoredStatus,
        archivedAt: null,
        archivedById: null,
        archivedFromStatus: null,
        updatedById: input.actorId,
        version: { increment: 1 },
      },
    })
    if (result.count !== 1) throw new AssetStoreError('ASSET_VERSION_CONFLICT')
    return this.get(tx, input.id).then((value) => value ?? invalidAsset())
  }

  async listVersions(tx: Prisma.TransactionClient, input: {
    assetId: string
    limit: number
    cursor?: string
  }) {
    validateLimit(input.limit)
    const asset = await tx.contentAsset.findUnique({ where: { id: input.assetId }, select: { id: true } })
    if (!asset) throw new AssetStoreError('ASSET_NOT_FOUND')
    const cursor = input.cursor ? decodeVersionCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.contentAssetVersion.findFirst({
        where: { id: cursor.id, assetId: input.assetId, versionNumber: cursor.versionNumber },
        select: { id: true },
      })
      if (!anchor) invalidCursor()
    }
    const rows = await tx.contentAssetVersion.findMany({
      where: {
        assetId: input.assetId,
        ...(cursor ? { versionNumber: { lt: cursor.versionNumber } } : {}),
      },
      orderBy: [{ versionNumber: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      include: {
        generationRecord: {
          select: {
            responseSnapshot: true,
            backgroundJob: {
              select: {
                contentAssetWorkflowRun: {
                  select: {
                    artifacts: {
                      where: { kind: 'GENERATED_IMAGE' },
                      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                      take: 1,
                      select: { id: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    })
    const hasMore = rows.length > input.limit
    const selected = hasMore ? rows.slice(0, input.limit) : rows
    const items = selected.map((version) => ({
      ...version,
      generatedImageArtifactId: version.generationRecord?.backgroundJob.contentAssetWorkflowRun?.artifacts[0]?.id ?? null,
      generationTruth: deriveAssetGenerationTruth(version.generationRecord?.responseSnapshot),
    }))
    const last = items.at(-1)
    return {
      items,
      nextCursor: hasMore && last ? encodeVersionCursor(last.versionNumber, last.id) : null,
    }
  }

  async selectGenerationKnowledge(tx: Prisma.TransactionClient, productId: string) {
    const product = await tx.product.findUnique({ where: { id: productId }, select: { id: true } })
    if (!product) throw new AssetStoreError('ASSET_PRODUCT_NOT_FOUND')
    const lockedEntries = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT entry.id
      FROM knowledge_entries entry
      WHERE entry.product_id = ${productId}::uuid
        AND entry.status = 'ACTIVE'
        AND entry.deleted_at IS NULL
        AND entry.current_version_number > 0
      ORDER BY entry.dimension ASC, entry.updated_at DESC, entry.id ASC
      FOR UPDATE OF entry
    `
    const selected = await Promise.all(lockedEntries.map(async ({ id }) => {
      const entry = await tx.knowledgeEntry.findUniqueOrThrow({ where: { id } })
      // The entry row lock freezes both lifecycle status and current pointer.
      // Version rows are database-enforced append-only, so the pointed row
      // cannot change while this transaction records its generation inputs.
      const currentVersion = await tx.knowledgeVersion.findUnique({
        where: { tenantId_entryId_versionNumber: {
          tenantId: entry.tenantId, entryId: entry.id, versionNumber: entry.currentVersionNumber,
        } },
        include: { evidence: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      })
      return currentVersion?.evidence.length ? { ...entry, currentVersion } : null
    }))
    return selected.filter((row): row is NonNullable<typeof row> => row !== null)
  }

  private async validateAssetLinks(
    tx: Prisma.TransactionClient,
    folderId: string | null | undefined,
    productId: string | null | undefined,
  ) {
    if (productId) {
      const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
        SELECT id, status::text AS status FROM products WHERE id = ${productId}::uuid FOR UPDATE
      `
      if (!product || product.status !== 'ACTIVE') throw new AssetStoreError('ASSET_PRODUCT_NOT_FOUND')
    }
    if (folderId) {
      const [folder] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
        SELECT id, status::text AS status FROM asset_folders WHERE id = ${folderId}::uuid FOR UPDATE
      `
      if (!folder || folder.status !== 'ACTIVE') throw new AssetStoreError('FOLDER_NOT_FOUND')
    }
  }

  private async validateGeneratedAssetLinks(
    tx: Prisma.TransactionClient,
    folderId: string | null | undefined,
    productId: string,
  ) {
    const [links] = await tx.$queryRaw<Array<{
      productStatus: 'ACTIVE' | 'ARCHIVED' | null
      folderStatus: 'ACTIVE' | 'ARCHIVED' | null
    }>>`
      SELECT *
      FROM app_private.lock_generation_asset_links(
        ${productId}::uuid,
        ${folderId ?? null}::uuid
      )
    `
    if (links?.productStatus !== 'ACTIVE') throw new AssetStoreError('ASSET_PRODUCT_NOT_FOUND')
    if (folderId) {
      if (links.folderStatus !== 'ACTIVE') throw new AssetStoreError('FOLDER_NOT_FOUND')
    }
  }

  private async validateFolderMove(tx: Prisma.TransactionClient, id: string, parentId: string | null) {
    if (parentId === id) throw new AssetStoreError('FOLDER_CYCLE')
    let parentDepth = 0
    if (parentId) {
      const ancestors = await this.folderAncestors(tx, parentId)
      if (ancestors.length === 0 || ancestors.some(({ status }) => status !== 'ACTIVE')) {
        throw new AssetStoreError('FOLDER_NOT_FOUND')
      }
      if (ancestors.some(({ id: ancestorId }) => ancestorId === id)) {
        throw new AssetStoreError('FOLDER_CYCLE')
      }
      parentDepth = ancestors.length
    }
    const subtreeHeight = await this.lockSubtreeAndHeight(tx, id)
    if (parentDepth + subtreeHeight > 5) throw new AssetStoreError('FOLDER_DEPTH_EXCEEDED')
  }

  private async folderDepth(tx: Prisma.TransactionClient, id: string, requireActive: boolean) {
    const ancestors = await this.folderAncestors(tx, id)
    if (ancestors.length === 0 || (requireActive && ancestors.some(({ status }) => status !== 'ACTIVE'))) {
      throw new AssetStoreError('FOLDER_NOT_FOUND')
    }
    return ancestors.length
  }

  private folderAncestors(tx: Prisma.TransactionClient, id: string) {
    return tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      WITH RECURSIVE ancestor_ids AS (
        SELECT id, parent_id FROM asset_folders WHERE id = ${id}::uuid
        UNION ALL
        SELECT parent.id, parent.parent_id
        FROM asset_folders parent
        JOIN ancestor_ids child ON child.parent_id = parent.id
      )
      SELECT folder.id, folder.status::text AS status
      FROM asset_folders folder
      JOIN ancestor_ids ON ancestor_ids.id = folder.id
      FOR UPDATE OF folder
    `
  }

  private async lockSubtreeAndHeight(tx: Prisma.TransactionClient, id: string) {
    const rows = await tx.$queryRaw<Array<{ depth: number }>>`
      WITH RECURSIVE descendants AS (
        SELECT id, 1 AS depth FROM asset_folders WHERE id = ${id}::uuid
        UNION ALL
        SELECT child.id, parent.depth + 1
        FROM asset_folders child
        JOIN descendants parent ON child.parent_id = parent.id
      ), locked AS (
        SELECT folder.id FROM asset_folders folder
        WHERE folder.id IN (SELECT id FROM descendants)
        FOR UPDATE
      )
      SELECT descendants.depth
      FROM descendants JOIN locked ON locked.id = descendants.id
    `
    if (rows.length === 0) throw new AssetStoreError('FOLDER_NOT_FOUND')
    return Math.max(...rows.map(({ depth }) => Number(depth)))
  }

  private async lockFolder(tx: Prisma.TransactionClient, id: string) {
    const [folder] = await tx.$queryRaw<Array<{
      id: string
      status: 'ACTIVE' | 'ARCHIVED'
      version: number
    }>>`
      SELECT id, status::text AS status, version
      FROM asset_folders WHERE id = ${id}::uuid FOR UPDATE
    `
    return folder
  }

  private async lockAsset(tx: Prisma.TransactionClient, id: string) {
    const [asset] = await tx.$queryRaw<Array<{
      id: string
      tenantId: string
      productId: string | null
      kind: AssetKind
      status: AssetStatus
      version: number
      currentVersionNumber: number
      archivedFromStatus: AssetStatus | null
    }>>`
      SELECT id, tenant_id AS "tenantId", product_id AS "productId", kind::text AS kind,
             status::text AS status, version,
             current_version_number AS "currentVersionNumber",
             archived_from_status::text AS "archivedFromStatus"
      FROM content_assets WHERE id = ${id}::uuid FOR UPDATE
    `
    return asset
  }

  private async throwFolderConflict(tx: Prisma.TransactionClient, id: string): Promise<never> {
    const folder = await tx.assetFolder.findUnique({ where: { id }, select: { id: true } })
    if (!folder) throw new AssetStoreError('FOLDER_NOT_FOUND')
    throw new AssetStoreError('FOLDER_VERSION_CONFLICT')
  }
}

function cleanRequired(value: string): string {
  const cleaned = value.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  if (!cleaned) throw new AssetStoreError('ASSET_INVALID')
  return cleaned
}

function cleanFolderName(value: string): string {
  const cleaned = value.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  if (!cleaned || cleaned.length > 160) throw new AssetStoreError('FOLDER_INVALID')
  return cleaned
}

function validateAssetFields(input: {
  title?: string
  body?: string
  language?: string
  market?: string
  targetRole?: string
  changeNote?: string
}): void {
  if (input.title !== undefined && cleanRequired(input.title).length > 240) invalidAsset()
  if (input.body !== undefined && input.body.trim().length > 100_000) invalidAsset()
  if (input.language !== undefined && input.language.trim().length > 16) invalidAsset()
  if (input.market !== undefined && input.market.trim().length > 80) invalidAsset()
  if (input.targetRole !== undefined && input.targetRole.trim().length > 160) invalidAsset()
  if (input.changeNote !== undefined && input.changeNote.trim().length > 500) invalidAsset()
}

function validateAssetSource(kind: AssetKind, hasText: boolean, hasUpload: boolean): void {
  if ((kind === 'COPY' && (!hasText || hasUpload)) || (kind !== 'COPY' && (!hasUpload || hasText))) {
    invalidAsset()
  }
}

function assetListFilters(input: {
  folderId?: string | null
  productId?: string
  kind?: AssetKind
  status?: AssetStatus
  channel?: AssetChannel
  market?: string
}): Prisma.Sql[] {
  const filters: Prisma.Sql[] = [Prisma.sql`TRUE`]
  if (input.folderId === null) filters.push(Prisma.sql`asset.folder_id IS NULL`)
  else if (input.folderId !== undefined) filters.push(Prisma.sql`asset.folder_id = ${input.folderId}::uuid`)
  if (input.productId !== undefined) filters.push(Prisma.sql`asset.product_id = ${input.productId}::uuid`)
  if (input.kind !== undefined) filters.push(Prisma.sql`asset.kind = ${input.kind}::"AssetKind"`)
  if (input.status !== undefined) filters.push(Prisma.sql`asset.status = ${input.status}::"AssetStatus"`)
  else filters.push(Prisma.sql`asset.status <> 'ARCHIVED'`)
  if (input.channel !== undefined) {
    filters.push(Prisma.sql`current_version.channel = ${input.channel}::"AssetChannel"`)
  }
  if (input.market !== undefined) filters.push(Prisma.sql`current_version.market = ${input.market}`)
  return filters
}

function mimeMatchesKind(kind: AssetKind, mimeType: string): boolean {
  if (kind === 'IMAGE' || kind === 'POSTER') return mimeType.startsWith('image/')
  if (kind === 'VIDEO' || kind === 'DIGITAL_HUMAN') return mimeType.startsWith('video/')
  if (kind === 'DOCUMENT') return mimeType.startsWith('text/')
    || mimeType === 'application/pdf'
    || mimeType.startsWith('application/vnd.openxmlformats-officedocument')
  return false
}

function cleanOptional(value: string | undefined): string | null {
  if (value === undefined) return null
  const cleaned = value.trim()
  return cleaned || null
}

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function validateLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('INVALID_LIMIT')
}

function encodeDateCursor(field: 'createdAt' | 'updatedAt', date: Date, id: string): string {
  return Buffer.from(JSON.stringify({ [field]: date.toISOString(), id })).toString('base64url')
}

function decodeDateCursor(value: string, field: 'createdAt' | 'updatedAt'): { date: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>
    const date = new Date(String(parsed[field]))
    if (Number.isNaN(date.getTime()) || typeof parsed.id !== 'string' || !isUuid(parsed.id)) throw new Error()
    return { date, id: parsed.id }
  } catch {
    return invalidCursor()
  }
}

function encodeVersionCursor(versionNumber: number, id: string): string {
  return Buffer.from(JSON.stringify({ versionNumber, id })).toString('base64url')
}

function decodeVersionCursor(value: string): { versionNumber: number; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>
    if (!Number.isInteger(parsed.versionNumber) || Number(parsed.versionNumber) < 1
      || typeof parsed.id !== 'string' || !isUuid(parsed.id)) throw new Error()
    return { versionNumber: Number(parsed.versionNumber), id: parsed.id }
  } catch {
    return invalidCursor()
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function invalidCursor(): never {
  throw new RangeError('INVALID_CURSOR')
}

function invalidAsset(): never {
  throw new AssetStoreError('ASSET_INVALID')
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
