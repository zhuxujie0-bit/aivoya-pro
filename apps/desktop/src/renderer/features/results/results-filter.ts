import type { LeadCandidatePayload } from '@aivoya/contracts'
import type { StoredCandidate } from '../../../shared/models.js'

export type DuplicateState = 'unique' | 'possible_duplicate' | 'excluded'

export interface ReviewCandidate extends StoredCandidate {
  readonly duplicateState: DuplicateState
}

export interface ResultFilters {
  readonly hasEmail: boolean
  readonly hasPhone: boolean
  readonly hasWebsite: boolean
  readonly duplicate: 'all' | DuplicateState
  readonly minimumConfidence: number
  readonly roles: readonly LeadCandidatePayload['companyRoles'][number][]
  readonly sources: readonly LeadCandidatePayload['sources'][number]['provider'][]
}

export function filterCandidates(
  candidates: readonly ReviewCandidate[],
  filters: ResultFilters,
): ReviewCandidate[] {
  return candidates.filter(({ candidate, duplicateState }) => {
    if (filters.hasEmail && !hasEvidencedContact(candidate, 'email')) return false
    if (filters.hasPhone && !hasEvidencedContact(candidate, 'phone')) return false
    if (filters.hasWebsite && !candidate.websiteUrl) return false
    if (filters.duplicate !== 'all' && duplicateState !== filters.duplicate) return false
    if (candidate.confidence < filters.minimumConfidence) return false
    if (filters.roles.length > 0 && !candidate.companyRoles.some((role) => filters.roles.includes(role))) return false
    if (filters.sources.length > 0 && !candidate.sources.some(({ provider }) => filters.sources.includes(provider))) return false
    return true
  })
}

export function resultMetrics(candidates: readonly ReviewCandidate[]): {
  raw: number
  unique: number
  websites: number
  emails: number
  phones: number
} {
  return {
    raw: candidates.length,
    unique: candidates.filter(({ duplicateState }) => duplicateState === 'unique').length,
    websites: candidates.filter(({ candidate }) => Boolean(candidate.websiteUrl)).length,
    emails: candidates.filter(({ candidate }) => hasContact(candidate, 'email')).length,
    phones: candidates.filter(({ candidate }) => hasContact(candidate, 'phone')).length,
  }
}

function hasContact(candidate: LeadCandidatePayload, kind: 'email' | 'phone'): boolean {
  return candidate.contacts.some((contact) => contact.kind === kind)
}

function hasEvidencedContact(candidate: LeadCandidatePayload, kind: 'email' | 'phone'): boolean {
  if (!hasContact(candidate, kind)) return false
  return candidate.evidence.some(({ field }) => field === kind)
}
