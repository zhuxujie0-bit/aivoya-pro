import {
  LeadImportCommitItemSchema,
  LeadImportPreviewItemSchema,
} from '@aivoya/contracts'
import type { LeadCandidatePayload, LeadImportDisposition } from '@aivoya/contracts'
import type { z } from 'zod'
import { Prisma, type Lead, type Prisma as PrismaTypes } from '../generated/prisma/client.js'
import { normalizeAddress, normalizeCompanyName } from './lead-normalization.js'

export type LeadPreviewItem = z.infer<typeof LeadImportPreviewItemSchema>
export type LeadCommitItem = z.infer<typeof LeadImportCommitItemSchema>

export type LeadCommitResolution = Readonly<{
  field: string
  resolution: 'keep_aivoya' | 'use_incoming'
}>

export class LeadStore {
  count(tx: PrismaTypes.TransactionClient): Promise<number> {
    return tx.lead.count()
  }

  async get(tx: PrismaTypes.TransactionClient, id: string) {
    const lead = await tx.lead.findUnique({ where: { id } })
    if (!lead) return null
    const contacts = await tx.leadContactPoint.findMany({ where: { leadId: id } })
    const identities = await tx.leadExternalIdentity.findMany({ where: { leadId: id } })
    const sources = await tx.leadSource.findMany({ where: { leadId: id }, orderBy: { collectedAt: 'desc' } })
    const evidence = await tx.leadEvidence.findMany({ where: { leadId: id }, orderBy: { collectedAt: 'desc' } })
    return { ...lead, contacts, identities, sources, evidence }
  }

  async list(tx: PrismaTypes.TransactionClient, input: { limit: number; cursor?: string }) {
    const cursor = input.cursor ? decodeCursor(input.cursor) : undefined
    const rows = await tx.lead.findMany({
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      include: { _count: { select: { contacts: true, sources: true, evidence: true } } },
    })
    const hasMore = rows.length > input.limit
    const items = hasMore ? rows.slice(0, input.limit) : rows
    const last = items.at(-1)
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
    }
  }

  async previewCandidate(
    tx: PrismaTypes.TransactionClient,
    candidate: LeadCandidatePayload,
  ): Promise<LeadPreviewItem> {
    const match = await this.findMatch(tx, candidate)
    if (!match) return {
      candidateId: candidate.candidateId,
      disposition: 'create',
      matchLeadId: null,
      conflicts: [],
      errors: [],
    }

    const conflicts = conflictsFor(match, candidate)
    return {
      candidateId: candidate.candidateId,
      disposition: conflicts.length > 0 ? 'conflict' : hasEnrichment(match, candidate) ? 'enrich' : 'unchanged',
      matchLeadId: match.id,
      conflicts,
      errors: [],
    }
  }

  async commitCandidate(
    tx: PrismaTypes.TransactionClient,
    candidate: LeadCandidatePayload,
    input: {
      disposition: LeadImportDisposition
      matchLeadId: string | null
      resolutions: readonly LeadCommitResolution[]
      actorId: string
    },
  ): Promise<LeadCommitItem> {
    if (!input.matchLeadId) {
      const tenantId = await transactionTenantId(tx)
      const lead = await tx.lead.create({ data: leadCreateData(candidate, tenantId, input.actorId) })
      await this.appendCandidateData(tx, lead, candidate)
      return commitItem(candidate.candidateId, 'create', lead.id)
    }

    const existing = await tx.lead.findUnique({ where: { id: input.matchLeadId } })
    if (!existing) return commitItem(candidate.candidateId, 'invalid', null, ['MATCH_LEAD_NOT_FOUND'])
    const resolutions = new Map(input.resolutions.map(({ field, resolution }) => [field, resolution]))
    const data = leadUpdateData(existing, candidate, resolutions, input.actorId)
    const changed = Object.keys(data).some((key) => !['updatedById', 'version'].includes(key))
    if (changed) {
      await tx.lead.update({ where: { id: existing.id }, data })
    }
    await this.appendCandidateData(tx, existing, candidate)
    return commitItem(
      candidate.candidateId,
      input.disposition === 'conflict' ? 'conflict' : changed ? 'enrich' : 'unchanged',
      existing.id,
    )
  }

  private async findMatch(
    tx: PrismaTypes.TransactionClient,
    candidate: LeadCandidatePayload,
  ): Promise<Lead | null> {
    if (candidate.primaryDomain) {
      const byDomain = await tx.lead.findFirst({ where: { primaryDomain: candidate.primaryDomain } })
      if (byDomain) return byDomain
    }
    for (const identity of candidate.externalIdentities) {
      const match = await tx.leadExternalIdentity.findFirst({
        where: { provider: identity.provider, externalId: identity.externalId },
        include: { lead: true },
      })
      if (match) return match.lead
    }
    for (const contact of candidate.contacts.filter(({ kind }) => kind === 'phone')) {
      const match = await tx.leadContactPoint.findFirst({
        where: { kind: 'PHONE', normalizedValue: contact.normalizedValue },
        include: { lead: true },
      })
      if (match && geographyCompatible(match.lead, candidate)) return match.lead
    }
    const normalizedName = normalizeCompanyName(candidate.displayName)
    const normalizedAddress = normalizeAddress(candidate.address)
    if (normalizedAddress) {
      return tx.lead.findFirst({ where: { normalizedName, normalizedAddress } })
    }
    return null
  }

  private async appendCandidateData(
    tx: PrismaTypes.TransactionClient,
    lead: Pick<Lead, 'id' | 'tenantId'>,
    candidate: LeadCandidatePayload,
  ): Promise<void> {
    if (candidate.contacts.length > 0) {
      await tx.leadContactPoint.createMany({
        data: candidate.contacts.map((contact) => ({
          tenantId: lead.tenantId,
          leadId: lead.id,
          kind: contactKind(contact.kind),
          value: contact.value,
          normalizedValue: contact.normalizedValue,
          label: contact.label ?? null,
        })),
        skipDuplicates: true,
      })
    }
    if (candidate.externalIdentities.length > 0) {
      await tx.leadExternalIdentity.createMany({
        data: candidate.externalIdentities.map((identity) => ({
          tenantId: lead.tenantId,
          leadId: lead.id,
          provider: identity.provider,
          externalId: identity.externalId,
        })),
        skipDuplicates: true,
      })
    }
    if (candidate.sources.length > 0) {
      await tx.leadSource.createMany({
        data: candidate.sources.map((source) => ({
          id: source.sourceId,
          tenantId: lead.tenantId,
          leadId: lead.id,
          provider: source.provider,
          sourceUrl: source.sourceUrl,
          query: source.query ?? null,
          pageTitle: source.pageTitle ?? null,
          collectedAt: new Date(source.collectedAt),
          metadata: toJson(source.metadata ?? {}),
        })),
        skipDuplicates: true,
      })
    }
    if (candidate.evidence.length > 0) {
      await tx.leadEvidence.createMany({
        data: candidate.evidence.map((evidence) => ({
          tenantId: lead.tenantId,
          leadId: lead.id,
          field: evidence.field,
          value: evidence.value,
          sourceUrl: evidence.sourceUrl,
          pageTitle: evidence.pageTitle,
          collectedAt: new Date(evidence.collectedAt),
          method: evidence.method,
          excerpt: evidence.excerpt,
        })),
      })
    }
  }
}

function leadCreateData(
  candidate: LeadCandidatePayload,
  tenantId: string,
  actorId: string,
): PrismaTypes.LeadUncheckedCreateInput {
  return {
    tenantId,
    displayName: candidate.displayName,
    legalName: candidate.legalName ?? null,
    normalizedName: normalizeCompanyName(candidate.displayName),
    companyRoles: candidate.companyRoles,
    description: candidate.description ?? null,
    primaryDomain: candidate.primaryDomain ?? null,
    websiteUrl: candidate.websiteUrl ?? null,
    country: candidate.country ?? null,
    region: candidate.region ?? null,
    city: candidate.city ?? null,
    address: candidate.address ?? null,
    normalizedAddress: normalizeAddress(candidate.address) ?? null,
    latitude: candidate.latitude ?? null,
    longitude: candidate.longitude ?? null,
    relevanceReason: candidate.relevanceReason ?? null,
    confidence: candidate.confidence,
    createdById: actorId,
    updatedById: actorId,
  }
}

async function transactionTenantId(tx: PrismaTypes.TransactionClient): Promise<string> {
  const [row] = await tx.$queryRaw<Array<{ tenant_id: string }>>`
    SELECT app_private.current_tenant_id()::text AS tenant_id
  `
  if (!row) throw new Error('TENANT_CONTEXT_REQUIRED')
  return row.tenant_id
}

function leadUpdateData(
  existing: Lead,
  candidate: LeadCandidatePayload,
  resolutions: ReadonlyMap<string, 'keep_aivoya' | 'use_incoming'>,
  actorId: string,
): PrismaTypes.LeadUpdateInput {
  const data: PrismaTypes.LeadUpdateInput = { updatedById: actorId, version: { increment: 1 } }
  const manual = new Set(existing.manualFields)
  const assign = <K extends keyof LeadCandidatePayload & keyof Lead>(field: K) => {
    const incoming = candidate[field]
    if (incoming === undefined) return
    const mayReplace = !manual.has(field) || resolutions.get(field) === 'use_incoming'
    if (mayReplace && !fieldValuesEqual(existing[field], incoming)) {
      ;(data as Record<string, unknown>)[field] = incoming
    }
  }
  for (const field of [
    'legalName', 'description', 'primaryDomain', 'websiteUrl', 'country',
    'region', 'city', 'address', 'latitude', 'longitude', 'relevanceReason', 'confidence',
  ] as const) assign(field)
  if (!manual.has('companyRoles')) {
    const roles = [...new Set([...existing.companyRoles, ...candidate.companyRoles])]
    if (roles.length !== existing.companyRoles.length) data.companyRoles = roles
  }
  if (candidate.address && data.address) data.normalizedAddress = normalizeAddress(candidate.address) ?? null
  return data
}

function conflictsFor(existing: Lead, candidate: LeadCandidatePayload): LeadPreviewItem['conflicts'] {
  const manual = new Set(existing.manualFields)
  const conflicts: LeadPreviewItem['conflicts'] = []
  for (const field of [
    'legalName', 'description', 'primaryDomain', 'websiteUrl', 'country',
    'region', 'city', 'address', 'latitude', 'longitude', 'relevanceReason', 'confidence',
  ] as const) {
    const incoming = candidate[field]
    const current = existing[field]
    if (manual.has(field) && incoming !== undefined && current != null && String(current) !== String(incoming)) {
      conflicts.push({
        field,
        existingValue: String(current),
        incomingValue: String(incoming),
        manuallyEdited: true,
        defaultResolution: 'keep_aivoya',
      })
    }
  }
  return conflicts
}

function hasEnrichment(existing: Lead, candidate: LeadCandidatePayload): boolean {
  for (const field of [
    'legalName', 'description', 'primaryDomain', 'websiteUrl', 'country',
    'region', 'city', 'address', 'latitude', 'longitude', 'relevanceReason',
  ] as const) {
    if (existing[field] == null && candidate[field] !== undefined) return true
  }
  return candidate.companyRoles.some((role) => !existing.companyRoles.includes(role))
    || candidate.contacts.length > 0 || candidate.sources.length > 0 || candidate.evidence.length > 0
}

function geographyCompatible(existing: Lead, candidate: LeadCandidatePayload): boolean {
  if (existing.country && candidate.country && existing.country !== candidate.country) return false
  if (existing.city && candidate.city && existing.city !== candidate.city) return false
  return true
}

function fieldValuesEqual(existing: unknown, incoming: unknown): boolean {
  if (existing == null || incoming == null) return existing == incoming
  return String(existing) === String(incoming)
}

function contactKind(kind: LeadCandidatePayload['contacts'][number]['kind']):
  'EMAIL' | 'PHONE' | 'CONTACT_PAGE' | 'LINKEDIN' | 'FACEBOOK' | 'INSTAGRAM' | 'YOUTUBE' | 'X' | 'WHATSAPP' {
  return kind.toUpperCase() as ReturnType<typeof contactKind>
}

function commitItem(
  candidateId: string,
  disposition: LeadImportDisposition,
  leadId: string | null,
  errors: string[] = [],
): LeadCommitItem {
  return { candidateId, disposition, leadId, webUrl: null, errors }
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

function encodeCursor(updatedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ updatedAt: updatedAt.toISOString(), id })).toString('base64url')
}

function decodeCursor(value: string): { updatedAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { updatedAt?: unknown; id?: unknown }
    const updatedAt = new Date(String(parsed.updatedAt))
    if (Number.isNaN(updatedAt.getTime()) || typeof parsed.id !== 'string') throw new Error()
    return { updatedAt, id: parsed.id }
  } catch {
    throw new RangeError('INVALID_CURSOR')
  }
}
