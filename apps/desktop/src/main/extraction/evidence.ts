import type { LeadEvidencePayload } from '@aivoya/contracts'

export function evidence(input: Omit<LeadEvidencePayload, 'excerpt'> & { excerpt: string }): LeadEvidencePayload {
  return {
    ...input,
    excerpt: input.excerpt.replace(/\s+/gu, ' ').trim().slice(0, 500),
  }
}
