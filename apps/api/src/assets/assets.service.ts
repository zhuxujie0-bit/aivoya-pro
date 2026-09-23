import { Inject, Injectable } from '@nestjs/common'
import {
  assetPageSchema,
  assetVersionPageSchema,
  assetVersionViewSchema,
  assetViewSchema,
  signedDownloadResponseSchema,
  type AssetListQuery,
  type AssetView,
} from '@aivoya/contracts'
import {
  AssetStore,
  AuditService,
  type CommandResponse,
  IdempotentCommandService,
  type Prisma,
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'
import type { ObjectStorageProvider, ProviderExecutionContext } from '@aivoya/provider-sdk'

import type { AuthContext } from '../auth/auth-context.js'
import { OBJECT_STORAGE_PROVIDER } from '../uploads/uploads.service.js'
import { AssetHttpError, rethrowAssetError } from './assets.errors.js'
import { isThumbnailableMimeType, loadOrRenderAssetThumbnail } from './asset-thumbnail.js'

type AssetRow = NonNullable<Awaited<ReturnType<AssetStore['get']>>>
type AssetVersionRow = Awaited<ReturnType<AssetStore['listVersions']>>['items'][number]

@Injectable()
export class AssetsService {
  constructor(
    @Inject(AssetStore) private readonly assets: AssetStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE_PROVIDER) private readonly storage: ObjectStorageProvider,
  ) {}

  async list(auth: AuthContext, requestId: string, query: AssetListQuery) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.assets.listAssets(tx, {
        limit: query.limit,
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        ...(query.folderId === undefined ? {} : { folderId: query.folderId }),
        ...(query.productId === undefined ? {} : { productId: query.productId }),
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.channel === undefined ? {} : { channel: query.channel }),
        ...(query.market === undefined ? {} : { market: query.market }),
      }))
      return assetPageSchema.parse({ items: page.items.map((asset) => this.view(asset)), nextCursor: page.nextCursor })
    } catch (error) { rethrowAssetError(error) }
  }

  async get(auth: AuthContext, requestId: string, id: string) {
    try {
      const asset = await withTenantTransaction(this.context(auth, requestId), (tx) => this.assets.get(tx, id))
      if (!asset) throw new AssetHttpError('ASSET_NOT_FOUND', 404)
      return this.view(asset)
    } catch (error) { rethrowAssetError(error) }
  }

  async history(auth: AuthContext, requestId: string, id: string, query: {
    limit: number
    cursor?: string | undefined
  }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.assets.listVersions(tx, {
        assetId: id, limit: query.limit, ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }))
      return assetVersionPageSchema.parse({
        items: page.items.map((version) => this.versionView(version)), nextCursor: page.nextCursor,
      })
    } catch (error) { rethrowAssetError(error) }
  }

  create(auth: AuthContext, requestId: string, key: string | undefined, body: {
    kind: 'COPY' | 'IMAGE' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN' | 'DOCUMENT'
    folderId?: string | null | undefined
    productId?: string | null | undefined
    uploadId?: string | undefined
    title: string
    body?: string | undefined
    language?: string | undefined
    channel?: 'EMAIL' | 'LINKEDIN' | 'WHATSAPP' | 'LANDING_PAGE' | 'GENERAL' | undefined
    market?: string | undefined
    targetRole?: string | undefined
  }) {
    return this.command(auth, requestId, key, 'POST /api/v1/assets', 'POST', '/api/v1/assets', body,
      async (tx, context) => {
        const asset = await this.assets.createAsset(tx, {
          tenantId: auth.tenantId, actorId: auth.actorId, kind: body.kind, title: body.title,
          ...(body.folderId === undefined ? {} : { folderId: body.folderId }),
          ...(body.productId === undefined ? {} : { productId: body.productId }),
          ...(body.uploadId === undefined ? {} : { uploadId: body.uploadId }),
          ...(body.body === undefined ? {} : { body: body.body }),
          ...(body.language === undefined ? {} : { language: body.language }),
          ...(body.channel === undefined ? {} : { channel: body.channel }),
          ...(body.market === undefined ? {} : { market: body.market }),
          ...(body.targetRole === undefined ? {} : { targetRole: body.targetRole }),
        })
        await this.audit.append(tx, context, {
          action: 'ASSET_CREATED', resourceType: 'content_asset', resourceId: asset.id, outcome: 'SUCCESS',
          after: {
            kind: asset.kind, status: asset.status, version: asset.version,
            currentVersionNumber: asset.currentVersion.versionNumber,
          },
        })
        return {
          statusCode: 201,
          body: this.view(asset),
          headers: { location: `/api/v1/assets/${asset.id}` },
        }
      })
  }

  update(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: {
    version: number
    folderId?: string | null | undefined
    title?: string | undefined
    body?: string | undefined
    language?: string | undefined
    channel?: 'EMAIL' | 'LINKEDIN' | 'WHATSAPP' | 'LANDING_PAGE' | 'GENERAL' | undefined
    market?: string | undefined
    targetRole?: string | undefined
    changeNote?: string | undefined
  }) {
    return this.command(auth, requestId, key, `PATCH /api/v1/assets/${id}`, 'PATCH', '/api/v1/assets/:id', body,
      async (tx, context) => {
        const asset = await this.assets.reviseAsset(tx, {
          id, actorId: auth.actorId, version: body.version,
          ...(body.folderId === undefined ? {} : { folderId: body.folderId }),
          ...(body.title === undefined ? {} : { title: body.title }),
          ...(body.body === undefined ? {} : { body: body.body }),
          ...(body.language === undefined ? {} : { language: body.language }),
          ...(body.channel === undefined ? {} : { channel: body.channel }),
          ...(body.market === undefined ? {} : { market: body.market }),
          ...(body.targetRole === undefined ? {} : { targetRole: body.targetRole }),
          ...(body.changeNote === undefined ? {} : { changeNote: body.changeNote }),
        })
        await this.audit.append(tx, context, {
          action: 'ASSET_UPDATED', resourceType: 'content_asset', resourceId: asset.id, outcome: 'SUCCESS',
          after: {
            status: asset.status, version: asset.version,
            currentVersionNumber: asset.currentVersion.versionNumber,
          },
        })
        return { statusCode: 200, body: this.view(asset) }
      })
  }

  approve(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `POST /api/v1/assets/${id}/approve`, 'POST',
      '/api/v1/assets/:id/approve', body, async (tx, context) => {
        const asset = await this.assets.approveAsset(tx, { id, version: body.version, actorId: auth.actorId })
        await this.audit.append(tx, context, {
          action: 'ASSET_APPROVED', resourceType: 'content_asset', resourceId: asset.id, outcome: 'SUCCESS',
          after: { status: asset.status, version: asset.version, currentVersionNumber: asset.currentVersion.versionNumber },
        })
        return { statusCode: 200, body: this.view(asset) }
      })
  }

  archive(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `DELETE /api/v1/assets/${id}`, 'DELETE', '/api/v1/assets/:id', body,
      async (tx, context) => {
        const asset = await this.assets.archiveAsset(tx, { id, version: body.version, actorId: auth.actorId })
        await this.audit.append(tx, context, {
          action: 'ASSET_ARCHIVED', resourceType: 'content_asset', resourceId: asset.id, outcome: 'SUCCESS',
          after: { status: asset.status, version: asset.version, archivedFromStatus: asset.archivedFromStatus },
        })
        return { statusCode: 200, body: this.view(asset) }
      })
  }

  restore(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `POST /api/v1/assets/${id}/restore`, 'POST',
      '/api/v1/assets/:id/restore', body, async (tx, context) => {
        const asset = await this.assets.restoreAsset(tx, { id, version: body.version, actorId: auth.actorId })
        await this.audit.append(tx, context, {
          action: 'ASSET_RESTORED', resourceType: 'content_asset', resourceId: asset.id, outcome: 'SUCCESS',
          after: { status: asset.status, version: asset.version },
        })
        return { statusCode: 200, body: this.view(asset) }
      })
  }

  async download(
    auth: AuthContext,
    requestId: string,
    id: string,
    signal: AbortSignal,
    disposition: 'inline' | 'attachment' = 'attachment',
  ) {
    try {
      const context = this.context(auth, requestId)
      const authorized = await withTenantTransaction(context, async (tx) => {
        const asset = await this.assets.get(tx, id)
        if (!asset) throw new AssetHttpError('ASSET_NOT_FOUND', 404)
        const version = asset.currentVersion
        if (asset.status === 'ARCHIVED' || version.body !== null || !version.objectKey || !version.mimeType
          || version.size === null || !version.sha256) {
          throw new AssetHttpError('ASSET_NOT_DOWNLOADABLE', 409)
        }
        return { objectKey: version.objectKey, title: version.title, versionNumber: version.versionNumber }
      })
      const signed = await this.storage.signDownload({
        key: authorized.objectKey,
        filename: authorized.title,
        expiresInSeconds: 600,
        disposition,
      }, this.providerContext(auth, requestId, signal))
      await withTenantTransaction(context, (tx) => this.audit.append(tx, context, {
        action: 'ASSET_DOWNLOAD_SIGNED', resourceType: 'content_asset', resourceId: id, outcome: 'SUCCESS',
        after: { currentVersionNumber: authorized.versionNumber, expiresInSeconds: 600 },
      }))
      return signedDownloadResponseSchema.parse({ url: signed.url, expiresAt: signed.expiresAt.toISOString() })
    } catch (error) { rethrowAssetError(error) }
  }

  /**
   * 卡片缩略图（480px WebP），按需生成、按源文件哈希缓存在对象存储里。原理见 asset-thumbnail.ts。
   *
   * 源的选取：资产本身是位图（海报、图片）就用它的当前版本；否则用它的生成封面
   * （手册、视频等的 generatedImageArtifact）。两者都没有时 404，前端退回默认图标。
   *
   * 不写审计：它和列表读取同级，只给看过列表的人看已经看得到的东西的缩小版；
   * 若为每张缩略图各写一条审计，打开一次内容资产页就是十几条噪音。原图下载仍走 download 并记审计。
   */
  async thumbnail(auth: AuthContext, requestId: string, id: string, signal: AbortSignal): Promise<Uint8Array> {
    try {
      const context = this.context(auth, requestId)
      const source = await withTenantTransaction(context, async (tx) => {
        const asset = await this.assets.get(tx, id)
        if (!asset) throw new AssetHttpError('ASSET_NOT_FOUND', 404)
        const version = asset.currentVersion
        if (version.objectKey && version.sha256 && isThumbnailableMimeType(version.mimeType)) {
          return { key: version.objectKey, sha256: version.sha256 }
        }
        if (version.generatedImageArtifactId) {
          const artifact = await tx.contentAssetWorkflowArtifact.findFirst({
            where: { tenantId: auth.tenantId, id: version.generatedImageArtifactId },
            select: { objectKey: true, sha256: true, mimeType: true },
          })
          if (artifact && isThumbnailableMimeType(artifact.mimeType)) {
            return { key: artifact.objectKey, sha256: artifact.sha256 }
          }
        }
        throw new AssetHttpError('ASSET_THUMBNAIL_UNAVAILABLE', 404)
      })

      return await loadOrRenderAssetThumbnail(this.storage, this.providerContext(auth, requestId, signal), source)
    } catch (error) { rethrowAssetError(error) }
  }

  private async command<T>(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    scope: string,
    method: string,
    routeTemplate: string,
    body: unknown,
    execute: (tx: Prisma.TransactionClient, context: TenantTransactionContext) => Promise<CommandResponse<T>>,
  ) {
    try {
      const context = this.context(auth, requestId)
      return await this.idempotency.execute<T>({
        context, scope, idempotencyKey: key, method, routeTemplate, contentType: 'application/json', body,
      }, (tx) => execute(tx, context))
    } catch (error) { rethrowAssetError(error) }
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }

  private providerContext(auth: AuthContext, requestId: string, signal: AbortSignal): ProviderExecutionContext {
    return { tenantId: auth.tenantId, requestId, signal }
  }

  private view(asset: AssetRow): AssetView {
    return assetViewSchema.parse({
      id: asset.id, folderId: asset.folderId, productId: asset.productId, kind: asset.kind,
      status: asset.status, version: asset.version, currentVersion: this.versionView(asset.currentVersion),
      archivedAt: asset.archivedAt?.toISOString() ?? null,
      archivedById: asset.archivedById,
      archivedFromStatus: asset.archivedFromStatus,
      createdAt: asset.createdAt.toISOString(), updatedAt: asset.updatedAt.toISOString(),
    })
  }

  private versionView(version: AssetVersionRow) {
    return assetVersionViewSchema.parse({
      id: version.id,
      versionNumber: version.versionNumber,
      title: version.title,
      body: version.body,
      language: version.language,
      channel: version.channel,
      market: version.market,
      targetRole: version.targetRole,
      mimeType: version.mimeType,
      size: version.size?.toString() ?? null,
      sha256: version.sha256,
      durationMs: version.durationMs,
      width: version.width,
      height: version.height,
      generationRecordId: version.generationRecordId,
      generatedImageArtifactId: version.generatedImageArtifactId ?? null,
      generationTruth: version.generationTruth,
      createdAt: version.createdAt.toISOString(),
    })
  }
}
