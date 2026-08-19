import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { RunJournalEvidenceAuthority } from './run-journal-evidence-authority.js'

describe('RunJournalEvidenceAuthority', () => {
  it('verifies Summary provenance against tenant, Agent, Reflection and source Event', async () => {
    const summaryId = randomUUID()
    const verifier = vi.fn(async () => true)
    const authority = new RunJournalEvidenceAuthority('xiwei', { verifyRunSummaryEvidence: verifier })
    const input = {
      authorityId: 'run-journal-evidence', tenantId: randomUUID(), sourceEventId: randomUUID(),
      entity: { type: 'product-category', id: 'precision-component' },
      evidenceRefs: [`run-summary:${summaryId}`],
    }
    await expect(authority.verify(input)).resolves.toEqual({ status: 'VERIFIED' })
    expect(verifier).toHaveBeenCalledWith({
      tenantId: input.tenantId, agentId: 'xiwei', sourceEventId: input.sourceEventId,
      summaryIds: [summaryId],
    })
  })

  it('rejects malformed or unbound Summary references', async () => {
    const authority = new RunJournalEvidenceAuthority('xiwei', {
      verifyRunSummaryEvidence: vi.fn(async () => false),
    })
    await expect(authority.verify({
      authorityId: 'run-journal-evidence', tenantId: randomUUID(), sourceEventId: randomUUID(),
      evidenceRefs: ['knowledge-evidence:bad'],
    })).resolves.toEqual({ status: 'INVALID', reason: 'RUN_SUMMARY_REFERENCE_INVALID' })
  })

  it('propagates verifier outages so the Generic Projector retries the Candidate', async () => {
    const authority = new RunJournalEvidenceAuthority('xiwei', {
      verifyRunSummaryEvidence: vi.fn(async () => { throw new Error('database unavailable') }),
    })
    await expect(authority.verify({
      authorityId: 'run-journal-evidence', tenantId: randomUUID(), sourceEventId: randomUUID(),
      evidenceRefs: [`run-summary:${randomUUID()}`],
    })).rejects.toThrow('database unavailable')
  })
})
