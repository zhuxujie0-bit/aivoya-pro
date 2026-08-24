import { createHash } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import {
  LeadDetailSchema,
  LeadListResponseSchema,
  type LeadImportCommitRequest,
  type LeadImportPreviewRequest,
  type LeadListQuery,
} from '@aivoya/contracts'
import {
  AuditService,
  IdempotentCommandService,
  ImportBatchStore,
  LeadStore,
  withTenantTransaction,
} from '@aivoya/database'
import type { AuthContext } from '../auth/auth-context.js'
import { LeadsHttpError, rethrowLeadsError } from './leads.errors.js'

@Injectable()
export class LeadsService {
  constructor(
    @Inject(LeadStore) private readonly leads: LeadStore,
    @Inject(ImportBatchStore) private readonly imports: ImportBatchStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, requestId: string, query: LeadListQuery) {
    try {
      const page = await withTenantTransaction(context(auth, requestId), (tx) => this.leads.list(tx, {
        limit: query.limit,
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }))
      return LeadListResponseSchema.parse({
        items: page.items.map((lead) => ({
          id: lead.id, displayName: lead.displayName, companyRoles: lead.companyRoles,
          primaryDomain: lead.primaryDomain, websiteUrl: lead.websiteUrl,
          country: lead.country, region: lead.region, city: lead.city,
          contactCount: lead._count.contacts, sourceCount: lead._count.sources,
          evidenceCount: lead._count.evidence, updatedAt: lead.updatedAt.toISOString(),
        })),
        nextCursor: page.nextCursor,
      })
    } catch (error) {
      rethrowLeadsError(error)
    }
  }

  async get(auth: AuthContext, requestId: string, id: string) {
    try {
      const lead = await withTenantTransaction(context(auth, requestId), (tx) => this.leads.get(tx, id))
      if (!lead) throw new LeadsHttpError('LEAD_NOT_FOUND', 404)
      return LeadDetailSchema.parse({
        id: lead.id, displayName: lead.displayName, legalName: lead.legalName,
        companyRoles: lead.companyRoles, description: lead.description,
        primaryDomain: lead.primaryDomain, websiteUrl: lead.websiteUrl,
        country: lead.country, region: lead.region, city: lead.city,
        address: lead.address,
        latitude: lead.latitude === null ? null : Number(lead.latitude),
        longitude: lead.longitude === null ? null : Number(lead.longitude),
        contactCount: lead.contacts.length, sourceCount: lead.sources.length,
        evidenceCount: lead.evidence.length, manualFields: lead.manualFields,
        contacts: lead.contacts.map((contact) => ({
          kind: contact.kind.toLowerCase(), value: contact.value,
          normalizedValue: contact.normalizedValue,
          ...(contact.label ? { label: contact.label } : {}),
        })),
        externalIdentities: lead.identities.map((identity) => ({
          provider: identity.provider, externalId: identity.externalId,
        })),
        sources: lead.sources.map((source) => ({
          sourceId: source.id, provider: source.provider, sourceUrl: source.sourceUrl,
          ...(source.query ? { query: source.query } : {}),
          ...(source.pageTitle ? { pageTitle: source.pageTitle } : {}),
          collectedAt: source.collectedAt.toISOString(), metadata: source.metadata,
        })),
        evidence: lead.evidence.map((evidence) => ({
          field: evidence.field, value: evidence.value, sourceUrl: evidence.sourceUrl,
          pageTitle: evidence.pageTitle, collectedAt: evidence.collectedAt.toISOString(),
          method: evidence.method, excerpt: evidence.excerpt,
        })),
        createdAt: lead.createdAt.toISOString(), updatedAt: lead.updatedAt.toISOString(),
      })
    } catch (error) {
      rethrowLeadsError(error)
    }
  }

  async preview(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    body: LeadImportPreviewRequest,
  ) {
    const transactionContext = context(auth, requestId)
    try {
      return await this.idempotency.execute({
        context: transactionContext,
        scope: 'POST /api/v1/leads/imports/preview',
        idempotencyKey: key,
        method: 'POST', routeTemplate: '/api/v1/leads/imports/preview',
        contentType: 'application/json', body,
      }, async (tx) => {
        const preview = await this.imports.createPreviewInTransaction(tx, transactionContext, {
          ...body, requestHash: canonicalHash(body),
        })
        await this.audit.append(tx, transactionContext, {
          action: 'LEAD_IMPORT_PREVIEWED', resourceType: 'lead_import_batch',
          resourceId: preview.batchId, outcome: 'SUCCESS',
          after: { itemCount: preview.items.length, summary: preview.summary },
        })
        return { statusCode: 201, body: preview }
      })
    } catch (error) {
      rethrowLeadsError(error)
    }
  }

  async commit(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    batchId: string,
    body: LeadImportCommitRequest,
  ) {
    const transactionContext = context(auth, requestId)
    try {
      return await this.idempotency.execute({
        context: transactionContext,
        scope: `POST /api/v1/leads/imports/${batchId}/commit`,
        idempotencyKey: key,
        method: 'POST', routeTemplate: '/api/v1/leads/imports/:batchId/commit',
        contentType: 'application/json', body,
      }, async (tx) => {
        const resolutions = body.resolutions.reduce<Record<string, Array<{
          field: typeof body.resolutions[number]['field']
          resolution: typeof body.resolutions[number]['resolution']
        }>>>((grouped, { candidateId, field, resolution }) => {
          ;(grouped[candidateId] ??= []).push({ field, resolution })
          return grouped
        }, {})
        const committed = await this.imports.commitInTransaction(tx, transactionContext, batchId,
          resolutions)
        await this.audit.append(tx, transactionContext, {
          action: 'LEAD_IMPORT_COMMITTED', resourceType: 'lead_import_batch',
          resourceId: batchId, outcome: 'SUCCESS',
          after: {
            summary: committed.summary,
            leadIds: committed.items.flatMap(({ leadId }) => leadId ? [leadId] : []),
          },
        })
        return { statusCode: 201, body: committed }
      })
    } catch (error) {
      rethrowLeadsError(error)
    }
  }
}

function context(auth: AuthContext, requestId: string) {
  return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
}

function canonicalHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}
