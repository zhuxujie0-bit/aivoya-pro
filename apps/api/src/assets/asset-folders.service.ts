import { Inject, Injectable } from '@nestjs/common'
import { assetFolderPageSchema, assetFolderViewSchema } from '@aivoya/contracts'
import {
  AssetStore,
  AuditService,
  type CommandResponse,
  IdempotentCommandService,
  type Prisma,
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { rethrowAssetError } from './assets.errors.js'

@Injectable()
export class AssetFoldersService {
  constructor(
    @Inject(AssetStore) private readonly assets: AssetStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, requestId: string, query: {
    limit: number
    cursor?: string | undefined
    parentId?: string | null | undefined
    includeArchived?: boolean | undefined
  }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.assets.listFolders(tx, {
        limit: query.limit,
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        ...(query.parentId === undefined ? {} : { parentId: query.parentId }),
        ...(query.includeArchived === undefined ? {} : { includeArchived: query.includeArchived }),
      }))
      return assetFolderPageSchema.parse({
        items: page.items.map((folder) => this.view(folder)),
        nextCursor: page.nextCursor,
      })
    } catch (error) { rethrowAssetError(error) }
  }

  create(auth: AuthContext, requestId: string, key: string | undefined, body: {
    name: string
    parentId: string | null
  }) {
    return this.command(auth, requestId, key, 'POST /api/v1/asset-folders', 'POST',
      '/api/v1/asset-folders', body, async (tx, context) => {
        const folder = await this.assets.createFolder(tx, {
          tenantId: auth.tenantId, actorId: auth.actorId, name: body.name, parentId: body.parentId,
        })
        await this.audit.append(tx, context, {
          action: 'ASSET_FOLDER_CREATED', resourceType: 'asset_folder', resourceId: folder.id,
          outcome: 'SUCCESS', after: { parentId: folder.parentId, status: folder.status, version: folder.version },
        })
        return {
          statusCode: 201,
          body: this.view(folder),
          headers: { location: `/api/v1/asset-folders/${folder.id}` },
        }
      })
  }

  update(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: {
    version: number
    name?: string | undefined
    parentId?: string | null | undefined
  }) {
    return this.command(auth, requestId, key, `PATCH /api/v1/asset-folders/${id}`, 'PATCH',
      '/api/v1/asset-folders/:id', body, async (tx, context) => {
        const folder = await this.assets.updateFolder(tx, {
          id, actorId: auth.actorId, version: body.version,
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.parentId === undefined ? {} : { parentId: body.parentId }),
        })
        await this.audit.append(tx, context, {
          action: 'ASSET_FOLDER_UPDATED', resourceType: 'asset_folder', resourceId: folder.id,
          outcome: 'SUCCESS', after: { parentId: folder.parentId, status: folder.status, version: folder.version },
        })
        return { statusCode: 200, body: this.view(folder) }
      })
  }

  archive(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `DELETE /api/v1/asset-folders/${id}`, 'DELETE',
      '/api/v1/asset-folders/:id', body, async (tx, context) => {
        const folder = await this.assets.archiveFolder(tx, { id, actorId: auth.actorId, version: body.version })
        await this.audit.append(tx, context, {
          action: 'ASSET_FOLDER_ARCHIVED', resourceType: 'asset_folder', resourceId: folder.id,
          outcome: 'SUCCESS', after: { status: folder.status, version: folder.version },
        })
        return { statusCode: 200, body: this.view(folder) }
      })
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

  private view(folder: {
    id: string
    parentId: string | null
    name: string
    status: string
    version: number
    createdAt: Date
    updatedAt: Date
  }) {
    return assetFolderViewSchema.parse({
      id: folder.id, parentId: folder.parentId, name: folder.name, status: folder.status,
      version: folder.version, createdAt: folder.createdAt.toISOString(), updatedAt: folder.updatedAt.toISOString(),
    })
  }
}
