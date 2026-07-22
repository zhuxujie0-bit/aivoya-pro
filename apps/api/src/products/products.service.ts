import { Inject, Injectable } from '@nestjs/common'
import {
  productFilePageSchema,
  productFileViewSchema,
  productPageSchema,
  productViewSchema,
  type ProductFileView,
  type ProductView,
} from '@aivoya/contracts'
import {
  AuditService,
  type CommandResponse,
  IdempotentCommandService,
  type Prisma,
  ProductStore,
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { rethrowProductError, ProductHttpError } from './products.errors.js'

@Injectable()
export class ProductsService {
  constructor(
    @Inject(ProductStore) private readonly products: ProductStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async create(auth: AuthContext, requestId: string, key: string | undefined, body: { name: string; description?: string | undefined }) {
    return this.command(auth, requestId, key, 'POST /api/v1/products', 'POST', '/api/v1/products', body, async (tx, context) => {
      const product = await this.products.create(tx, {
        tenantId: auth.tenantId, actorId: auth.actorId, name: body.name,
        ...(body.description === undefined ? {} : { description: body.description }),
      })
      await this.audit.append(tx, context, {
        action: 'PRODUCT_CREATED', resourceType: 'product', resourceId: product.id, outcome: 'SUCCESS',
        after: { name: product.name, status: product.status, version: product.version },
      })
      return { statusCode: 201, body: this.productView(product), headers: { location: `/api/v1/products/${product.id}` } }
    })
  }

  async list(auth: AuthContext, requestId: string, query: { limit: number; cursor?: string | undefined }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.products.list(tx, query))
      return productPageSchema.parse({ items: page.items.map((row) => this.productView(row)), nextCursor: page.nextCursor })
    } catch (error) { rethrowProductError(error) }
  }

  async get(auth: AuthContext, requestId: string, id: string) {
    const row = await withTenantTransaction(this.context(auth, requestId), (tx) => this.products.get(tx, id))
    if (!row) throw new ProductHttpError('PRODUCT_NOT_FOUND', 404)
    return this.productView(row)
  }

  async update(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: {
    version: number; name?: string | undefined; description?: string | null | undefined
  }) {
    return this.command(auth, requestId, key, `PATCH /api/v1/products/${id}`, 'PATCH', '/api/v1/products/:id', body, async (tx, context) => {
      const before = await this.products.get(tx, id)
      if (!before) throw new ProductHttpError('PRODUCT_NOT_FOUND', 404)
      await this.products.update(tx, { id, actorId: auth.actorId, ...body })
      const product = await this.products.get(tx, id)
      await this.audit.append(tx, context, {
        action: 'PRODUCT_UPDATED', resourceType: 'product', resourceId: id, outcome: 'SUCCESS',
        before: { name: before.name, description: before.description, version: before.version },
        after: { name: product!.name, description: product!.description, version: product!.version },
      })
      return { statusCode: 200, body: this.productView(product!) }
    })
  }

  async archive(auth: AuthContext, requestId: string, key: string | undefined, id: string) {
    return this.command(auth, requestId, key, `DELETE /api/v1/products/${id}`, 'DELETE', '/api/v1/products/:id', null, async (tx, context) => {
      const product = await this.products.archive(tx, id, auth.actorId)
      const view = await this.products.get(tx, id)
      await this.audit.append(tx, context, {
        action: 'PRODUCT_ARCHIVED', resourceType: 'product', resourceId: id, outcome: 'SUCCESS',
        after: { status: product.status, version: product.version },
      })
      return { statusCode: 200, body: this.productView(view!) }
    })
  }

  async attach(auth: AuthContext, requestId: string, key: string | undefined, productId: string, body: { uploadId: string }) {
    return this.command(auth, requestId, key, `POST /api/v1/products/${productId}/files`, 'POST', '/api/v1/products/:id/files', body, async (tx, context) => {
      const file = await this.products.attachFile(tx, { productId, uploadId: body.uploadId, actorId: auth.actorId })
      await this.audit.append(tx, context, {
        action: 'PRODUCT_FILE_ATTACHED', resourceType: 'product_file', resourceId: file.id, outcome: 'SUCCESS',
        after: { productId, originalName: file.originalName, mimeType: file.mimeType, size: file.size.toString() },
      })
      return { statusCode: 201, body: this.fileView(file) }
    })
  }

  async listFiles(auth: AuthContext, requestId: string, productId: string, query: { limit: number; cursor?: string | undefined }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.products.listFiles(tx, productId, query))
      return productFilePageSchema.parse({ items: page.items.map((row) => this.fileView(row)), nextCursor: page.nextCursor })
    } catch (error) { rethrowProductError(error) }
  }

  private async command<T>(auth: AuthContext, requestId: string, key: string | undefined, scope: string,
    method: string, routeTemplate: string, body: unknown,
    execute: (tx: Prisma.TransactionClient, context: TenantTransactionContext) => Promise<CommandResponse<T>>) {
    try {
      const context = this.context(auth, requestId)
      return await this.idempotency.execute<T>({
        context, scope, idempotencyKey: key,
        method, routeTemplate, contentType: 'application/json', body,
      }, (tx) => execute(tx, context))
    } catch (error) { rethrowProductError(error) }
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }

  private productView(row: { id: string; name: string; description: string | null; status: string; version: number;
    createdAt: Date; updatedAt: Date; _count?: { files: number; knowledgeEntries: number } }): ProductView {
    return productViewSchema.parse({
      id: row.id, name: row.name, description: row.description, status: row.status,
      knowledgePointCount: row._count?.knowledgeEntries ?? 0, sourceFileCount: row._count?.files ?? 0,
      version: row.version, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    })
  }

  private fileView(row: { id: string; productId: string; originalName: string; mimeType: string; size: bigint;
    sha256: string; kind: string; status: string; createdAt: Date }): ProductFileView {
    return productFileViewSchema.parse({
      id: row.id,
      productId: row.productId,
      originalName: row.originalName,
      mimeType: row.mimeType,
      size: row.size.toString(),
      sha256: row.sha256,
      kind: row.kind,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    })
  }
}
