import type { EvidenceAuthority, EvidenceVerification } from './agent-memory-event-projector.js'

export interface RunSummaryEvidenceVerifier {
  verifyRunSummaryEvidence(input: Readonly<{
    tenantId: string
    agentId: string
    sourceEventId: string
    summaryIds: readonly string[]
  }>): Promise<boolean>
}

export class RunJournalEvidenceAuthority implements EvidenceAuthority {
  readonly authorityId = 'run-journal-evidence'

  constructor(
    private readonly agentId: string,
    private readonly verifier: RunSummaryEvidenceVerifier,
  ) {}

  async verify(input: Parameters<EvidenceAuthority['verify']>[0]): Promise<EvidenceVerification> {
    const summaryIds = input.evidenceRefs.flatMap((reference) => {
      const match = /^run-summary:([0-9a-f-]{36})$/iu.exec(reference)
      return match?.[1] ? [match[1]] : []
    })
    if (summaryIds.length === 0 || summaryIds.length !== input.evidenceRefs.length
      || new Set(summaryIds).size !== summaryIds.length) {
      return { status: 'INVALID', reason: 'RUN_SUMMARY_REFERENCE_INVALID' }
    }
    const verified = await this.verifier.verifyRunSummaryEvidence({
      tenantId: input.tenantId,
      agentId: this.agentId,
      sourceEventId: input.sourceEventId,
      summaryIds,
    })
    return verified
      ? { status: 'VERIFIED' }
      : { status: 'INVALID', reason: 'RUN_SUMMARY_PROVENANCE_INVALID' }
  }
}
