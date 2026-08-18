import { createHash } from 'node:crypto'

import type {
  LieyingAssertedContact,
  LieyingContactResponseRef,
  LieyingExcludedContact,
  LieyingPossibleContact,
} from '@aivoya/contracts'

import {
  assessPersonName,
  canonicalizeDomain,
  gradeDomain,
  isConfusableWithZone,
  isInsideZone,
  isUnattendedSystemMailbox,
  mailboxNamesPerson,
  namesSameCompany,
  readProfileUrl,
  sharesDistinctiveWord,
  type LieyingCanonicalDomain,
} from './lieying-identity-evidence.js'

/**
 * Contact enrichment, fake tier: deterministic, offline, and deliberately hard to satisfy.
 *
 * A contact assertion attaches a mailbox to a real person at a real company, and a wrong one is
 * used as if it were right. So the rule mirrors the company identity rule: only structural
 * evidence asserts. For a person that evidence is a personal mailbox on a domain only the verified
 * company can control — and each half of that has to hold on its own. A matching name proves
 * nothing (every country has thousands of them); a domain that merely *contains* the company's
 * domain is a separate registration a stranger can hold; and a local part that does not spell this
 * person's name is a company channel, not a person.
 *
 * Two rules govern everything below, and neither can be traded away:
 *
 *  - Independence raises confidence in a claim; it never converts a claim into a proof. No count of
 *    weak evidence, from however many separate sources, releases a channel.
 *  - What decides a row is what its strings can prove, not which field they arrived in. `email`,
 *    `company_domain` and `profile_url` are all graded by the same yardstick as the anchor itself.
 *
 * Rows that cannot be asserted are reported as POSSIBLE with the exact basis and no channels; rows
 * that are about somebody else, or about nobody, are excluded with a reason. A run with no
 * assertable row stops with an empty result — and still reports every row-level verdict, so
 * "possible" and "dropped" never become indistinguishable.
 */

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
  /**
   * The row-level verdicts, reported even though the run produced nothing assertable. A stop is a
   * statement about the run; it must not erase what was decided about each row, or "this row is a
   * possible contact" and "this row was dropped" become the same observation.
   */
  readonly possibleContacts: LieyingPossibleContact[]
  readonly excluded: LieyingExcludedContact[]
  readonly warnings: string[]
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
  readonly companyName?: string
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
  const companyName = firstString(record, ['company_name', 'companyName', 'employer', 'employer_name', 'employerName', 'organization', 'organisation'])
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
    ...(companyName ? { companyName } : {}),
    rawPayload: record,
  }
}

/**
 * Split an address into the part that may name a person and the part that may prove a company. The
 * split is at the last `@`, because that is where a mail transport splits it: an address carrying a
 * second `@` delivers to the *last* domain, and reading the first one is how `victim.example` ends
 * up standing in for `attacker.net`.
 */
function emailParts(email: string): { localPart: string; domainRaw: string } | undefined {
  const trimmed = email.trim()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return undefined
  return { localPart: trimmed.slice(0, at).toLowerCase(), domainRaw: trimmed.slice(at + 1) }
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
      possibleContacts: [],
      excluded: [],
      warnings: [],
    }
  }
  if (!input.company.domain || input.company.domain.trim().length === 0) {
    return {
      status: 'STOPPED',
      reasonCode: 'INSUFFICIENT_OR_STALE_EVIDENCE',
      detail: 'The company artifact carries no observed domain; no contact can be structurally bound to this company.',
      possibleContacts: [],
      excluded: [],
      warnings: [],
    }
  }

  // The anchor is graded before any row is read, by the same rule a row's domain is graded by. If
  // the company was pinned to gmail.com, to a marketplace, to a hosting slug or to a placeholder,
  // then no string in this run can prove exclusive control by *this* company — a row matching that
  // anchor matches a stranger. There is no proof standard to apply, so nothing may be asserted.
  const anchorGrade = gradeDomain(input.company.domain)
  const anchor: LieyingCanonicalDomain | undefined =
    anchorGrade.authority === 'ORGANIZATION' && anchorGrade.ascii && anchorGrade.labels
      ? { ascii: anchorGrade.ascii, labels: anchorGrade.labels }
      : undefined
  const companyDomain = anchor?.ascii ?? input.company.domain.trim().toLowerCase()
  const anchorDefect = anchor
    ? undefined
    : anchorGrade.authority === 'MALFORMED'
      ? `The company artifact's domain ("${input.company.domain.trim()}") is not a well-formed domain name`
      : anchorGrade.authority === 'PLACEHOLDER'
        ? `The company artifact's domain ("${input.company.domain.trim()}") is a reserved or placeholder name that identifies no company`
        : `The company artifact's domain (${companyDomain}) is a ${anchorGrade.authority === 'FREE_MAIL' ? 'consumer mail host' : anchorGrade.authority === 'PLATFORM' ? 'platform operator' : 'slug inside somebody else\'s hosting zone'}, not a domain this company controls`

  const rows: ContactRow[] = []
  for (const response of [...input.responses].sort((left, right) => compareCodeUnits(left.providerId, right.providerId))) {
    for (const record of extractRows(response.payload)) {
      rows.push(toContactRow(response, record))
    }
  }

  const verdicts = rows.map((row) => ({ row, verdict: judgeRow(row, input.company, anchor, anchorDefect) }))
  resolveEmployerConflicts(verdicts)

  const excluded: LieyingExcludedContact[] = []
  const warnings: string[] = []
  const evidence: LieyingContactEvidence[] = []
  const assertedByEmail = new Map<string, { row: ContactRow; evidenceId: string }>()
  const possible: LieyingPossibleContact[] = []

  for (const { row, verdict } of verdicts) {
    if (verdict.kind === 'EXCLUDE') {
      excluded.push({
        providerId: row.providerId,
        providerRecordId: row.providerRecordId,
        ...(row.fullName ? { fullName: row.fullName } : {}),
        reasonCode: verdict.reasonCode,
        detail: verdict.detail,
      })
      continue
    }
    if (verdict.warning) warnings.push(verdict.warning)
    const record = mintContactEvidence(row, input.tenantId)
    evidence.push(record)
    if (verdict.kind === 'ASSERT') {
      const existing = assertedByEmail.get(verdict.mailbox)
      if (existing) {
        // Same mailbox, same person. Conflicting titles stay visible as warnings.
        if (existing.row.title !== row.title) {
          warnings.push(`Duplicate contact row for ${verdict.mailbox} carries a conflicting title ("${existing.row.title ?? 'unknown'}" vs "${row.title ?? 'unknown'}"); both rows are kept as one contact.`)
        }
        continue
      }
      assertedByEmail.set(verdict.mailbox, { row, evidenceId: record.id })
      continue
    }
    possible.push({
      contactId: `possible-contact:${sha256(canonicalJson({ tenantId: input.tenantId, providerId: row.providerId, providerRecordId: row.providerRecordId }))}`,
      identityState: 'POSSIBLE',
      identityBasis: verdict.basis,
      fullName: row.fullName!,
      ...(row.title ? { title: row.title } : {}),
      roleRelevance: roleRelevance(row.title),
      channels: [],
      reason: verdict.reason,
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

  const sortedPossible = sortContacts(possible)
  const sortedExcluded = [...excluded].sort((left, right) =>
    compareCodeUnits(left.providerId, right.providerId)
    || compareCodeUnits(left.providerRecordId, right.providerRecordId))
  const sortedWarnings = uniqueSorted(warnings)

  if (contacts.length === 0) {
    // An empty candidate set with an explanation is processable; a wrong contact would be used as
    // if it were right. Nothing here was assertable, so the run stops instead of guessing — and it
    // still carries every row-level verdict, because a stop must not hide what was decided.
    const shared = possible.filter((contact) => contact.identityBasis.includes('shared_mailbox_only')).length
    const parts = anchorDefect ? [`${anchorDefect}, so no row can be bound to it.`] : []
    parts.push(`${rows.length} contact row(s) were retrieved, ${possible.length} could be named as possible contacts at ${companyDomain}, and none carried a personal email on the company domain.`)
    if (shared > 0) parts.push(`${shared} row(s) offered only a shared mailbox (info@/sales@-style), which is a company channel, not a person.`)
    if (possible.length > shared) parts.push('Remaining rows rest on provider claims or profile pages alone.')
    if (sortedExcluded.length > 0) parts.push(`${sortedExcluded.length} row(s) were dropped as being about another company or about no identifiable person.`)
    return {
      status: 'STOPPED',
      reasonCode: 'INSUFFICIENT_OR_STALE_EVIDENCE',
      detail: parts.join(' '),
      possibleContacts: sortedPossible,
      excluded: sortedExcluded,
      warnings: sortedWarnings,
    }
  }

  return {
    status: 'COMPLETED',
    contacts: rankAsserted(contacts),
    possibleContacts: sortedPossible,
    excluded: sortedExcluded,
    warnings: sortedWarnings,
    evidence: [...evidence].sort((left, right) => compareCodeUnits(left.id, right.id)),
  }
}

// --- Row-level judgment ---------------------------------------------------------------------------

type RowVerdict =
  | { readonly kind: 'ASSERT'; readonly mailbox: string; readonly warning?: string }
  | {
    readonly kind: 'POSSIBLE'
    readonly basis: LieyingPossibleContact['identityBasis'][number][]
    readonly reason: string
    readonly warning?: string
  }
  | {
    readonly kind: 'EXCLUDE'
    readonly reasonCode: LieyingExcludedContact['reasonCode']
    readonly detail: string
    readonly warning?: undefined
  }

function possibleVerdict(
  basis: LieyingPossibleContact['identityBasis'][number][],
  reason: string,
  profilePage: boolean,
): RowVerdict {
  return {
    kind: 'POSSIBLE',
    basis: profilePage ? [...basis, 'profile_page_not_identity'] : basis,
    reason,
  }
}

/**
 * Decide one row on what its own strings can prove. The order is the argument: who the row is
 * about, then which company it is about, then — only for a row about a person at this company —
 * whether the mailbox is that person's.
 */
function judgeRow(
  row: ContactRow,
  company: LieyingEnrichCompanyAnchor,
  anchor: LieyingCanonicalDomain | undefined,
  anchorDefect: string | undefined,
): RowVerdict {
  const nameKind = assessPersonName(row.fullName)
  if (nameKind !== 'PERSON') {
    return {
      kind: 'EXCLUDE',
      reasonCode: 'UNIDENTIFIABLE_PERSON',
      detail: nameKind === 'ABSENT'
        ? 'The row carries no person name; a contact without a name is not a person.'
        : nameKind === 'PLACEHOLDER'
          ? `The row's name ("${row.fullName}") is a placeholder, so the row identifies no human even where the company is proven.`
          : `The row's name ("${row.fullName}") names an organisational unit rather than a person, so there is no individual to bind.`,
    }
  }
  if (!anchor) {
    return { kind: 'EXCLUDE', reasonCode: 'NO_COMPANY_BINDING', detail: `${anchorDefect}, so nothing in this row can be tied to this company.` }
  }
  if (row.companyName && !namesSameCompany(row.companyName, company.companyName)) {
    return {
      kind: 'EXCLUDE',
      reasonCode: 'OTHER_COMPANY_DOMAIN',
      detail: `The row states its employer is "${row.companyName}", not ${company.companyName ?? 'the verified company'}; a row about another employer is evidence about somebody else.`,
    }
  }

  const profile = row.profileUrl ? readProfileUrl(row.profileUrl, anchor) : undefined
  if (profile?.fabricatesCompanyReference) {
    return {
      kind: 'EXCLUDE',
      reasonCode: 'NO_COMPANY_BINDING',
      detail: `The only reference to ${anchor.ascii} is inside a URL on ${profile.hostAscii ?? 'a third-party host'}, which that host's owner writes at will; a string an outsider can author is not a link to this company.`,
    }
  }
  const profilePage = profile !== undefined

  const declared = row.companyDomain ? gradeDomain(row.companyDomain) : undefined
  const declaredIsForeignOrganization = declared !== undefined
    && declared.authority === 'ORGANIZATION'
    && declared.ascii !== undefined
    && !isInsideZone(declared.ascii, anchor.ascii)

  const email = row.email ? emailParts(row.email) : undefined
  if (email) {
    const graded = gradeDomain(email.domainRaw)
    if (graded.authority === 'MALFORMED' || !graded.ascii || !graded.labels) {
      return {
        kind: 'EXCLUDE',
        reasonCode: 'OTHER_COMPANY_DOMAIN',
        detail: `The address "${row.email}" does not sit on a well-formed domain — mixed scripts, invisible characters or an unusable label — so it is a different name that merely renders like one, and anyone may hold it.`,
      }
    }
    if (isInsideZone(graded.ascii, anchor.ascii)) {
      if (isUnattendedSystemMailbox(email.localPart)) {
        return {
          kind: 'EXCLUDE',
          reasonCode: 'UNIDENTIFIABLE_PERSON',
          detail: `"${email.localPart}@" is an unattended system address that no human reads, so pairing it with a person's name identifies no reachable person.`,
        }
      }
      if (declaredIsForeignOrganization) {
        return possibleVerdict(
          ['provider_claim_only'],
          `The row carries a mailbox on ${anchor.ascii} but declares ${declared!.ascii} as the employer; the two contradict each other, and an unresolved dispute about who employs someone is not resolved by taking the convenient side.`,
          profilePage,
        )
      }
      if (mailboxNamesPerson(email.localPart, row.fullName!)) {
        return { kind: 'ASSERT', mailbox: `${email.localPart}@${graded.ascii}` }
      }
      return possibleVerdict(
        ['shared_mailbox_only'],
        'The only company-domain channel is a mailbox that does not spell this person\'s name, so it shows the company runs the address, not that this person reads it.',
        profilePage,
      )
    }
    if (graded.authority === 'ORGANIZATION') {
      // A name that reads like the company's own registrable name, but is not inside its zone, is a
      // separate registration a stranger can hold. Only names that *could* have been the company's
      // are tested this way: a hosting slug or a consumer mail host is already known not to be one,
      // and it stays a possible contact rather than becoming an impersonation finding.
      if (isConfusableWithZone(graded.ascii, anchor)) {
        return {
          kind: 'EXCLUDE',
          reasonCode: 'OTHER_COMPANY_DOMAIN',
          detail: `The address sits on ${graded.ascii}, which reads like ${anchor.ascii} without being inside it; that is a separate registration a stranger can hold, and containment is not identity.`,
        }
      }
      if (sharesDistinctiveWord(graded.labels, anchor, company.companyName)) {
        return possibleVerdict(
          ['foreign_or_unknown_email_domain'],
          `The address sits on ${graded.ascii}, which shares a word with the company but is not the verified domain; a corporate relationship has to be proven, not inferred from a shared word.`,
          profilePage,
        )
      }
      return {
        kind: 'EXCLUDE',
        reasonCode: 'OTHER_COMPANY_DOMAIN',
        detail: `The address sits on ${graded.ascii}, another organisation's domain; the same name at another company is not the same person.`,
      }
    }
    return possibleVerdict(
      ['foreign_or_unknown_email_domain'],
      `The address sits on ${graded.ascii}, a ${graded.authority === 'FREE_MAIL' ? 'consumer mail host' : graded.authority === 'PLATFORM' ? 'platform operator' : graded.authority === 'HOSTED_SUBDOMAIN' ? 'slug in a shared hosting zone' : 'reserved or placeholder'} domain open to anyone, so it cannot show that this company vouched for this person.`,
      profilePage,
    )
  }

  if (declared && declared.authority === 'ORGANIZATION' && declared.ascii) {
    if (isConfusableWithZone(declared.ascii, anchor)) {
      return {
        kind: 'EXCLUDE',
        reasonCode: 'NO_COMPANY_BINDING',
        detail: `The declared employer domain ${declared.ascii} embeds ${anchor.ascii} inside a zone somebody else controls; the field says "employer", the value proves control by another party.`,
      }
    }
    if (declaredIsForeignOrganization && !sharesDistinctiveWord(declared.labels!, anchor, company.companyName)) {
      return {
        kind: 'EXCLUDE',
        reasonCode: 'OTHER_COMPANY_DOMAIN',
        detail: `The declared employer domain ${declared.ascii} is another organisation's; a row bound to another company is not evidence about this one.`,
      }
    }
  }

  return possibleVerdict(
    ['provider_claim_only'],
    'The provider claims this person at this company, but no structural evidence (a personal company-domain email) proves it.',
    profilePage,
  )
}

/**
 * A person cannot hold two employers at once in one answer. When rows sharing a provider record id
 * disagree about who employs the person, the disagreement is the finding: the row that would have
 * asserted is demoted rather than picked, because picking would resolve the conflict by convenience.
 */
function resolveEmployerConflicts(verdicts: { row: ContactRow; verdict: RowVerdict }[]): void {
  const conflicted = new Set<string>()
  const byRecord = new Map<string, { row: ContactRow; verdict: RowVerdict }[]>()
  for (const entry of verdicts) {
    const group = byRecord.get(entry.row.providerRecordId)
    if (group) group.push(entry)
    else byRecord.set(entry.row.providerRecordId, [entry])
  }
  for (const [recordId, group] of byRecord) {
    const asserts = group.some((entry) => entry.verdict.kind === 'ASSERT')
    const elsewhere = group.some((entry) =>
      entry.verdict.kind === 'EXCLUDE' && entry.verdict.reasonCode === 'OTHER_COMPANY_DOMAIN')
    if (asserts && elsewhere) conflicted.add(recordId)
  }
  for (const [index, entry] of verdicts.entries()) {
    if (entry.verdict.kind !== 'ASSERT' || !conflicted.has(entry.row.providerRecordId)) continue
    verdicts[index] = {
      row: entry.row,
      verdict: {
        kind: 'POSSIBLE',
        basis: ['provider_claim_only'],
        reason: 'Another row for the same person places them at a different employer, so this mailbox is disputed; an unresolved conflict about who employs someone must not be settled by picking the convenient row.',
        warning: `Contact rows for provider record ${entry.row.providerRecordId} disagree about the employer; the company-domain mailbox is reported as possible rather than asserted.`,
      },
    }
  }
}
