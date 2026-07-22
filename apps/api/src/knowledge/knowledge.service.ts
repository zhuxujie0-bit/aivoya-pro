import { Inject, Injectable } from '@nestjs/common'
import {
  knowledgeCommandResponseSchema,
  knowledgeEntryPageSchema,
  knowledgeEntryViewSchema,
  knowledgeVersionViewSchema,
  type KnowledgeEntryView,
} from '@aivoya/contracts'
import {
  IdempotentCommandService,
  KnowledgeStore,
  type Prisma,
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { KnowledgeHttpError, rethrowKnowledgeError } from './knowledge.errors.js'

@Injectable()
export class KnowledgeService {
  constructor(
    @Inject(KnowledgeStore) private readonly knowledge: KnowledgeStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
  ) {}

  async list(auth: AuthContext, requestId: string, productId: string, query: {
    limit: number
    cursor?: string | undefined
    includeDoubted?: boolean | undefined
    includeDeleted?: boolean | undefined
  }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.knowledge.listByProduct(tx, {
        productId,
        ...query,
      }))
      return knowledgeEntryPageSchema.parse({
        items: page.items.map((entry) => this.entryView(entry)),
        nextCursor: page.nextCursor,
      })
    } catch (error) { rethrowKnowledgeError(error) }
  }

  async get(auth: AuthContext, requestId: string, id: string) {
    try {
      const entry = await withTenantTransaction(this.context(auth, requestId), (tx) => this.knowledge.get(tx, id))
      if (!entry) throw new KnowledgeHttpError('KNOWLEDGE_NOT_FOUND', 404)
      return this.entryView(entry)
    } catch (error) { rethrowKnowledgeError(error) }
  }

  async history(auth: AuthContext, requestId: string, entryId: string, query: { limit: number; cursor?: string | undefined }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.knowledge.history(tx, {
        entryId,
        ...query,
      }))
      return {
        items: page.items.map((version) => this.versionView(version)),
        nextCursor: page.nextCursor,
      }
    } catch (error) { rethrowKnowledgeError(error) }
  }

  revise(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: {
    version: number
    title: string
    body: string
    evidenceIds: string[]
  }) {
    return this.command(auth, requestId, key, `PATCH /api/v1/knowledge/${id}`, 'PATCH', '/api/v1/knowledge/:id', body,
      (tx, context) => this.knowledge.revise(tx, context, { id, ...body }))
  }

  doubt(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `POST /api/v1/knowledge/${id}/doubt`, 'POST', '/api/v1/knowledge/:id/doubt', body,
      (tx, context) => this.knowledge.doubt(tx, context, { id, ...body }))
  }

  delete(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `DELETE /api/v1/knowledge/${id}`, 'DELETE', '/api/v1/knowledge/:id', body,
      (tx, context) => this.knowledge.delete(tx, context, { id, ...body }))
  }

  restore(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: { version: number }) {
    return this.command(auth, requestId, key, `POST /api/v1/knowledge/${id}/restore`, 'POST', '/api/v1/knowledge/:id/restore', body,
      (tx, context) => this.knowledge.restore(tx, context, { id, ...body }))
  }

  rollback(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: {
    version: number
    targetVersionId: string
  }) {
    return this.command(auth, requestId, key, `POST /api/v1/knowledge/${id}/rollback`, 'POST', '/api/v1/knowledge/:id/rollback', body,
      (tx, context) => this.knowledge.rollback(tx, context, { id, ...body }))
  }

  private async command(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    scope: string,
    method: string,
    routeTemplate: string,
    body: unknown,
    execute: (tx: Prisma.TransactionClient, context: TenantTransactionContext) => Promise<NonNullable<Awaited<ReturnType<KnowledgeStore['get']>>>>,
  ) {
    try {
      const context = this.context(auth, requestId)
      return await this.idempotency.execute({
        context,
        scope,
        idempotencyKey: key,
        method,
        routeTemplate,
        contentType: 'application/json',
        body,
      }, async (tx) => ({ statusCode: 200, body: this.commandView(await execute(tx, context)) }))
    } catch (error) { rethrowKnowledgeError(error) }
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }

  private entryView(entry: NonNullable<Awaited<ReturnType<KnowledgeStore['get']>>>): KnowledgeEntryView {
    return knowledgeEntryViewSchema.parse({
      id: entry.id,
      productId: entry.productId,
      dimension: entry.dimension,
      status: entry.status,
      version: entry.version,
      currentVersion: this.versionView(entry.currentVersion),
      createdAt: entry.createdAt.toISOString(),
      updatedAt: entry.updatedAt.toISOString(),
    })
  }

  private commandView(entry: NonNullable<Awaited<ReturnType<KnowledgeStore['get']>>>) {
    return knowledgeCommandResponseSchema.parse({
      id: entry.id,
      productId: entry.productId,
      status: entry.status,
      version: entry.version,
      currentVersionId: entry.currentVersion.id,
      currentVersionNumber: entry.currentVersion.versionNumber,
    })
  }

  private versionView(version: {
    id: string
    versionNumber: number
    title: string
    body: string
    confidence: number
    origin: string
    createdById: string
    restoredFromVersionId: string | null
    createdAt: Date
    evidence: Array<{ id: string; productFileId: string; locator: unknown; excerpt: string; confidence: number }>
  }) {
    return knowledgeVersionViewSchema.parse({
      id: version.id,
      versionNumber: version.versionNumber,
      title: version.title,
      body: version.body,
      confidence: version.confidence,
      origin: version.origin,
      actorId: version.createdById,
      evidenceCount: version.evidence.length,
      restoredFromVersionId: version.restoredFromVersionId,
      createdAt: version.createdAt.toISOString(),
      evidence: version.evidence.map((evidence) => ({
        id: evidence.id,
        productFileId: evidence.productFileId,
        locator: evidence.locator,
        excerpt: evidence.excerpt,
        confidence: evidence.confidence,
      })),
    })
  }
}
