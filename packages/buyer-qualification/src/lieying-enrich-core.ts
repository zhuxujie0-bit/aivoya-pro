import { createHash } from 'node:crypto'

import type {
  LieyingAssertedContact,
  LieyingContactResponseRef,
  LieyingExcludedContact,
  LieyingPossibleContact,
} from '@aivoya/contracts'

/**
 * Contact enrichment, fake tier: deterministic, offline, and deliberately hard to satisfy.
 *
 * A contact assertion attaches a mailbox to a real person at a real company, and a wrong one is
 * used as if it were right. So the rule mirrors the company identity rule: only structural
 * evidence asserts. For a person that evidence is a personal email on the verified company's own
 * domain. A matching name proves nothing — every country has thousands of them — and social
 * profile pages, aggregator pages, and shared mailboxes (info@, sales@) are not personal identity
 * evidence either. Rows that cannot be asserted are reported as POSSIBLE with the exact basis, and
 * a run with no assertable row stops with an empty result and an explanation instead of shipping
 * the closest-looking contact.
 */

export const LIEYING_ENRICH_SHARED_MAILBOX_LOCAL_PARTS = Object.freeze([
  'admin',
  'careers',
  'contact',
  'enquiries',
  'hello',
  'help',
  'hr',
  'info',
  'mail',
  'marketing',
  'office',
  'orders',
  'sales',
  'service',
  'support',
  'team',
] as const)

const HIGH_ROLE_PATTERN = /purchas|procurement|sourcing|supply[\s-]?chain|category|buyer|owner|founder|principal/i
const MEDIUM_ROLE_PATTERN = /engineer|operations|logistics|general\s+manager|managing\s+director|ceo|cto|coo|director/i

export type LieyingEnrichmentStopReason = 'UNRESOLVED_COMPANY_IDENTITY' | 'INSUFFICIENT_OR_STALE_EVIDENCE'

export interface LieyingContactProviderResponse extends Omit<LieyingContactResponseRef, 'fixtureId'> {
  readonly payload: unknown
}

export interface LieyingEnrichCompanyAnchor {
  readonly candidateId: string
  readonly candidateFingerprint: string
  readonly discoveryRunId: string
  readonly resolvedCompanyId?: string
  readonly companyName?: string
  readonly domain?: string
}

export interface LieyingEnrichBuyerContactsInput {
  readonly tenantId: string
  readonly enrichedAt: string
  readonly company: LieyingEnrichCompanyAnchor
  readonly responses: readonly LieyingContactProviderResponse[]
}

/** One minted evidence record per contact row that survived into the output. */
export interface LieyingContactEvidence {
  readonly id: string
  readonly tenantId: string
  readonly referenceKind: 'canonical_external'
  readonly sourceType: 'contact_provider'
  readonly sourceId: string
  readonly claim: string
  readonly capturedAt: string
  readonly confidence: number
}

export interface LieyingEnrichmentStopped {
  readonly status: 'STOPPED'
  readonly reasonCode: LieyingEnrichmentStopReason
  readonly detail: string
}

export interface LieyingEnrichmentCompleted {
  readonly status: 'COMPLETED'
  readonly contacts: LieyingAssertedContact[]
  readonly possibleContacts: LieyingPossibleContact[]
  readonly excluded: LieyingExcludedContact[]
  readonly warnings: string[]
  readonly evidence: LieyingContactEvidence[]
}

export type LieyingEnrichmentDecision = LieyingEnrichmentStopped | LieyingEnrichmentCompleted

interface ContactRow {
  readonly providerId: string
  readonly providerRecordId: string
  readonly retrievedAt: string
  readonly sourceConfidence: number
  readonly fullName?: string
  readonly title?: string
  readonly email?: string
  readonly phone?: string
  readonly profileUrl?: string
  readonly companyDomain?: string
  readonly rawPayload: Record<string, unknown>
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(source).sort().map((key) => [key, canonicalValue(source[key])]),
    )
  }
  return value
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareCodeUnits)
}

const CONTACT_ROW_COLLECTION_KEYS = ['contacts', 'data', 'results', 'records'] as const

function extractRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === 'object' && !Array.isArray(entry))
  }
  if (payload !== null && typeof payload === 'object') {
    for (const key of CONTACT_ROW_COLLECTION_KEYS) {
      const nested = (payload as Record<string, unknown>)[key]
      if (Array.isArray(nested)) return extractRows(nested)
    }
    return [payload as Record<string, unknown>]
  }
  return []
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  }
  return undefined
}

function toContactRow(response: LieyingContactProviderResponse, record: Record<string, unknown>): ContactRow {
  const providerRecordId = firstString(record, ['person_id', 'personId', 'contact_id', 'contactId', 'id'])
    ?? `unidentified-${sha256(canonicalJson(record)).slice(0, 24)}`
  const fullName = firstString(record, ['full_name', 'fullName', 'name'])
  const title = firstString(record, ['title', 'job_title', 'jobTitle'])
  const email = firstString(record, ['email', 'email_address', 'emailAddress'])
  const phone = firstString(record, ['phone', 'phone_number', 'phoneNumber'])
  const profileUrl = firstString(record, ['profile_url', 'profileUrl', 'linkedin_url', 'linkedinUrl'])
  const companyDomain = firstString(record, ['company_domain', 'companyDomain', 'employer_domain', 'employerDomain'])
  return {
    providerId: response.providerId,
    providerRecordId,
    retrievedAt: response.retrievedAt,
    sourceConfidence: response.sourceConfidence,
    ...(fullName ? { fullName } : {}),
    ...(title ? { title } : {}),
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(profileUrl ? { profileUrl } : {}),
    ...(companyDomain ? { companyDomain } : {}),
    rawPayload: record,
  }
}

function normalizeDomain(value: string): string | undefined {
  const normalized = value.trim().toLowerCase().replace(/\.+$/, '')
  return normalized.length > 0 ? normalized : undefined
}

function emailParts(email: string): { localPart: string; domain: string } | undefined {
  const at = email.lastIndexOf('@')
  if (at <= 0 || at === email.length - 1) return undefined
  const localPart = email.slice(0, at).trim().toLowerCase()
  const domain = normalizeDomain(email.slice(at + 1))
  if (!domain) return undefined
  return { localPart, domain }
}

function isSharedMailbox(localPart: string): boolean {
  const bare = localPart.split('+', 1)[0]!
  return (LIEYING_ENRICH_SHARED_MAILBOX_LOCAL_PARTS as readonly string[]).includes(bare)
}

function roleRelevance(title: string | undefined): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (!title) return 'LOW'
  if (HIGH_ROLE_PATTERN.test(title)) return 'HIGH'
  if (MEDIUM_ROLE_PATTERN.test(title)) return 'MEDIUM'
  return 'LOW'
}

function mintContactEvidence(row: ContactRow, tenantId: string): LieyingContactEvidence {
  const id = `contact-evidence:${sha256(canonicalJson({
    tenantId,
    providerId: row.providerId,
    providerRecordId: row.providerRecordId,
    payload: row.rawPayload,
    retrievedAt: row.retrievedAt,
  }))}`
  return {
    id,
    tenantId,
    referenceKind: 'canonical_external',
    sourceType: 'contact_provider',
    sourceId: row.providerId,
    claim: `Contact provider ${row.providerId} row ${row.providerRecordId} claims ${row.fullName ?? 'an unnamed person'}${row.title ? ` (${row.title})` : ''}${row.companyDomain ? ` at domain ${row.companyDomain}` : ''}.`,
    capturedAt: row.retrievedAt,
    confidence: row.sourceConfidence,
  }
}

function sortContacts<T extends { contactId: string }>(contacts: readonly T[]): T[] {
  return [...contacts].sort((left, right) => compareCodeUnits(left.contactId, right.contactId))
}

const ROLE_RANK = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const

function rankAsserted(contacts: readonly LieyingAssertedContact[]): LieyingAssertedContact[] {
  return [...contacts].sort((left, right) =>
    ROLE_RANK[left.roleRelevance] - ROLE_RANK[right.roleRelevance]
    || compareCodeUnits(left.contactId, right.contactId))
}

/**
 * Enrich one verified company with contact rows named by the request. Pure: no I/O, no clock,
 * no randomness — the same input always produces the same decision.
 */
export function enrichBuyerContacts(input: LieyingEnrichBuyerContactsInput): LieyingEnrichmentDecision {
  if (input.tenantId.trim().length === 0) {
    throw new TypeError('tenantId is required')
  }
  for (const response of input.responses) {
    if (!Number.isFinite(response.sourceConfidence) || response.sourceConfidence < 0 || response.sourceConfidence > 1) {
      throw new TypeError('sourceConfidence must be finite and within [0, 1]')
    }
  }

  if (!input.company.resolvedCompanyId) {
    return {
      status: 'STOPPED',
      reasonCode: 'UNRESOLVED_COMPANY_IDENTITY',
      detail: 'The company artifact carries no resolved company identity; contact lookup cannot be bound to it.',
    }
  }
  const companyDomain = input.company.domain ? normalizeDomain(input.company.domain) : undefined
  if (!companyDomain) {
    return {
      status: 'STOPPED',
      reasonCode: 'INSUFFICIENT_OR_STALE_EVIDENCE',
      detail: 'The company artifact carries no observed domain; no contact can be structurally bound to this company.',
    }
  }

  const rows: ContactRow[] = []
  for (const response of [...input.responses].sort((left, right) => compareCodeUnits(left.providerId, right.providerId))) {
    for (const record of extractRows(response.payload)) {
      rows.push(toContactRow(response, record))
    }
  }

  const excluded: LieyingExcludedContact[] = []
  const bound: { row: ContactRow; boundByEmail: boolean }[] = []
  for (const row of rows) {
    if (!row.fullName) {
      excluded.push({
        providerId: row.providerId,
        providerRecordId: row.providerRecordId,
        reasonCode: 'UNIDENTIFIABLE_PERSON',
        detail: 'The row carries no person name; a contact without a name is not a person.',
      })
      continue
    }
    const email = row.email ? emailParts(row.email) : undefined
    const rowCompanyDomain = row.companyDomain ? normalizeDomain(row.companyDomain) : undefined
    const emailBinds = email !== undefined && email.domain === companyDomain
    const domainBinds = rowCompanyDomain !== undefined && rowCompanyDomain === companyDomain
    if (!emailBinds && !domainBinds) {
      // A row that names another company (or no company at all) is not evidence about this one.
      // Same name at a different company is a different person; it is excluded, never merged.
      excluded.push({
        providerId: row.providerId,
        providerRecordId: row.providerRecordId,
        fullName: row.fullName,
        reasonCode: email || rowCompanyDomain ? 'OTHER_COMPANY_DOMAIN' : 'NO_COMPANY_BINDING',
        detail: email || rowCompanyDomain
          ? `The row's domain (${email?.domain ?? rowCompanyDomain ?? 'unknown'}) does not match the verified company domain ${companyDomain}; the same name at another company is not the same person.`
          : 'The row carries no email or employer domain, so it cannot be bound to the verified company.',
      })
      continue
    }
    bound.push({ row, boundByEmail: emailBinds })
  }

  const warnings: string[] = []
  const evidence: LieyingContactEvidence[] = []
  const assertedByEmail = new Map<string, { row: ContactRow; evidenceId: string }>()
  const possible: LieyingPossibleContact[] = []

  for (const { row, boundByEmail } of bound) {
    const record = mintContactEvidence(row, input.tenantId)
    evidence.push(record)
    const email = row.email ? emailParts(row.email) : undefined
    const personalCompanyEmail = boundByEmail && email !== undefined && !isSharedMailbox(email.localPart)
    if (personalCompanyEmail && email) {
      const normalizedEmail = `${email.localPart}@${email.domain}`
      const existing = assertedByEmail.get(normalizedEmail)
      if (existing) {
        // Same mailbox, same person. Conflicting titles or employers stay visible as warnings.
        if (existing.row.title !== row.title) {
          warnings.push(`Duplicate contact row for ${normalizedEmail} carries a conflicting title ("${existing.row.title ?? 'unknown'}" vs "${row.title ?? 'unknown'}"); both rows are kept as one contact.`)
        }
        continue
      }
      assertedByEmail.set(normalizedEmail, { row, evidenceId: record.id })
      continue
    }

    const basis: LieyingPossibleContact['identityBasis'][number][] = []
    if (email && isSharedMailbox(email.localPart)) {
      basis.push('shared_mailbox_only')
    } else if (email && email.domain !== companyDomain) {
      basis.push('foreign_or_unknown_email_domain')
    } else if (!email) {
      basis.push('provider_claim_only')
    }
    if (row.profileUrl) basis.push('profile_page_not_identity')
    if (basis.length === 0) basis.push('provider_claim_only')
    possible.push({
      contactId: `possible-contact:${sha256(canonicalJson({ tenantId: input.tenantId, providerId: row.providerId, providerRecordId: row.providerRecordId }))}`,
      identityState: 'POSSIBLE',
      identityBasis: basis,
      fullName: row.fullName!,
      ...(row.title ? { title: row.title } : {}),
      roleRelevance: roleRelevance(row.title),
      channels: [],
      reason: basis.includes('shared_mailbox_only')
        ? 'The only company-domain channel is a shared mailbox, which is not personal identity evidence.'
        : basis.includes('foreign_or_unknown_email_domain')
          ? 'The row is bound to the company only by a declared employer domain; its email belongs to another domain and proves nothing about this person.'
          : 'The provider claims this person at this company, but no structural evidence (a personal company-domain email) proves it.',
      providerId: row.providerId,
      providerRecordId: row.providerRecordId,
      evidenceRefs: [record.id],
    })
  }

  const contacts: LieyingAssertedContact[] = [...assertedByEmail.entries()].map(([email, { row, evidenceId }]) => ({
    contactId: `contact:${sha256(canonicalJson({ tenantId: input.tenantId, resolvedCompanyId: input.company.resolvedCompanyId, email }))}`,
    identityState: 'ASSERTED' as const,
    identityBasis: ['company_domain_email'] as const,
    fullName: row.fullName!,
    ...(row.title ? { title: row.title } : {}),
    roleRelevance: roleRelevance(row.title),
    channels: [
      { kind: 'email' as const, value: email, verification: 'STRUCTURAL_DOMAIN_MATCH' as const },
      ...(row.phone ? [{ kind: 'phone' as const, value: row.phone, verification: 'PROVIDER_CLAIM' as const }] : []),
      ...(row.profileUrl ? [{ kind: 'profile' as const, value: row.profileUrl, verification: 'PROVIDER_CLAIM' as const }] : []),
    ],
    providerId: row.providerId,
    providerRecordId: row.providerRecordId,
    evidenceRefs: [evidenceId],
  }))

  if (contacts.length === 0) {
    // An empty candidate set with an explanation is processable; a wrong contact would be used as
    // if it were right. Nothing here was assertable, so the run stops instead of guessing.
    const shared = possible.filter((contact) => contact.identityBasis.includes('shared_mailbox_only')).length
    const parts = [
      `${rows.length} contact row(s) were retrieved, ${bound.length} could be bound to ${companyDomain}, and none carried a personal email on the company domain.`,
    ]
    if (shared > 0) parts.push(`${shared} row(s) offered only a shared mailbox (info@/sales@-style), which is a company channel, not a person.`)
    if (possible.length > shared) parts.push('Remaining bound rows rest on provider claims or profile pages alone.')
    return {
      status: 'STOPPED',
      reasonCode: 'INSUFFICIENT_OR_STALE_EVIDENCE',
      detail: parts.join(' '),
    }
  }

  return {
    status: 'COMPLETED',
    contacts: rankAsserted(contacts),
    possibleContacts: sortContacts(possible),
    excluded: [...excluded].sort((left, right) =>
      compareCodeUnits(left.providerId, right.providerId)
      || compareCodeUnits(left.providerRecordId, right.providerRecordId)),
    warnings: uniqueSorted(warnings),
    evidence: [...evidence].sort((left, right) => compareCodeUnits(left.id, right.id)),
  }
}
