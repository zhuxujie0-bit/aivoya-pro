import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { KnowledgeEvidenceAuthority } from './knowledge-evidence-authority.js'

describe('KnowledgeEvidenceAuthority', () => {
  it('verifies only current-tenant Evidence related to the source Event entity', async () => {
    const tenantId = randomUUID()
    const sourceEventId = randomUUID()
    const evidenceId = randomUUID()
    const verifier = vi.fn(async () => true)
    const authority = new KnowledgeEvidenceAuthority({ verifyKnowledgeEvidence: verifier })

    await expect(authority.verify({
      authorityId: 'knowledge-evidence', tenantId, sourceEventId,
      entity: { type: 'product-category', id: 'precision-gear' },
      evidenceRefs: [`knowledge-evidence:${evidenceId}`],
    })).resolves.toEqual({ status: 'VERIFIED' })
    expect(verifier).toHaveBeenCalledWith({ tenantId, sourceEventId, evidenceIds: [evidenceId] })
  })

  it('rejects malformed, cross-tenant, stale, or unrelated Evidence without throwing', async () => {
    const authority = new KnowledgeEvidenceAuthority({ verifyKnowledgeEvidence: vi.fn(async () => false) })
    await expect(authority.verify({
      authorityId: 'knowledge-evidence', tenantId: randomUUID(), sourceEventId: randomUUID(),
      evidenceRefs: ['foreign-evidence:value'],
    })).resolves.toEqual({ status: 'INVALID', reason: 'EVIDENCE_REFERENCE_INVALID' })
    await expect(authority.verify({
      authorityId: 'knowledge-evidence', tenantId: randomUUID(), sourceEventId: randomUUID(),
      evidenceRefs: [`knowledge-evidence:${randomUUID()}`],
    })).resolves.toEqual({ status: 'INVALID', reason: 'EVIDENCE_NOT_AUTHORITATIVE' })
  })
})
