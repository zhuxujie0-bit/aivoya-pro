import type { EvidenceAuthority, EvidenceVerification } from './agent-memory-event-projector.js'

export interface KnowledgeEvidenceVerifier {
  verifyKnowledgeEvidence(input: Readonly<{
    tenantId: string
    sourceEventId: string
    evidenceIds: readonly string[]
  }>): Promise<boolean>
}

export class KnowledgeEvidenceAuthority implements EvidenceAuthority {
  readonly authorityId = 'knowledge-evidence'

  constructor(private readonly verifier: KnowledgeEvidenceVerifier) {}

  async verify(input: Parameters<EvidenceAuthority['verify']>[0]): Promise<EvidenceVerification> {
    if (input.authorityId !== this.authorityId) {
      return { status: 'INVALID', reason: 'EVIDENCE_AUTHORITY_MISMATCH' }
    }
    const evidenceIds: string[] = []
    for (const ref of input.evidenceRefs) {
      const matched = /^knowledge-evidence:([0-9a-f-]{36})$/iu.exec(ref)
      if (!matched?.[1]) return { status: 'INVALID', reason: 'EVIDENCE_REFERENCE_INVALID' }
      evidenceIds.push(matched[1])
    }
    if (evidenceIds.length === 0) return { status: 'INVALID', reason: 'EVIDENCE_REFERENCE_INVALID' }
    return await this.verifier.verifyKnowledgeEvidence({
      tenantId: input.tenantId, sourceEventId: input.sourceEventId, evidenceIds,
    })
      ? { status: 'VERIFIED' }
      : { status: 'INVALID', reason: 'EVIDENCE_NOT_AUTHORITATIVE' }
  }
}
