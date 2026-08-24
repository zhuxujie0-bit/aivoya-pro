import type { LeadCandidatePayload } from '@aivoya/contracts'
import { describe, expect, it } from 'vitest'
import { filterCandidates, resultMetrics, type ReviewCandidate } from './results-filter.js'

const now = '2026-08-12T08:00:00.000Z'

function reviewCandidate(
  id: string,
  overrides: Partial<LeadCandidatePayload> = {},
  duplicateState: ReviewCandidate['duplicateState'] = 'unique',
): ReviewCandidate {
  return {
    taskId: '10000000-0000-4000-8000-000000000001',
    createdAt: now,
    updatedAt: now,
    duplicateState,
    candidate: {
      candidateId: id,
      displayName: id,
      companyRoles: ['buyer'],
      contacts: [],
      externalIdentities: [],
      sources: [],
      evidence: [],
      confidence: 0.8,
      ...overrides,
    },
  }
}

describe('results filter', () => {
  it('filters unique candidates by evidence-backed contact coverage', () => {
    const candidates = [
      reviewCandidate('10000000-0000-4000-8000-000000000010', {
        websiteUrl: 'https://example.de',
        contacts: [{ kind: 'email', value: 'hello@example.de', normalizedValue: 'hello@example.de' }],
        evidence: [{
          field: 'email', value: 'hello@example.de', sourceUrl: 'https://example.de/contact',
          pageTitle: 'Contact', collectedAt: now, method: 'mailto', excerpt: 'hello@example.de',
        }],
      }),
      reviewCandidate('10000000-0000-4000-8000-000000000011', {
        websiteUrl: 'https://no-email.de',
      }),
      reviewCandidate('10000000-0000-4000-8000-000000000012', {
        websiteUrl: 'https://duplicate.de',
        contacts: [{ kind: 'email', value: 'mail@duplicate.de', normalizedValue: 'mail@duplicate.de' }],
      }, 'possible_duplicate'),
    ]

    const visible = filterCandidates(candidates, {
      hasEmail: true,
      hasPhone: false,
      hasWebsite: true,
      duplicate: 'unique',
      minimumConfidence: 0,
      roles: [],
      sources: [],
    })

    expect(visible.map((item) => item.candidate.candidateId)).toEqual([
      '10000000-0000-4000-8000-000000000010',
    ])
    expect(resultMetrics(candidates)).toMatchObject({ raw: 3, unique: 2, websites: 3, emails: 2 })
  })
})
