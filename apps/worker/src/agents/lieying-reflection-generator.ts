import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createLieyingReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'lieying-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human overturns a company verification or dedup decision, capture the discriminating identity signal (domain, registration id, or normalized name) and confirm it against the current provider Evidence before creating or merging the lead record.',
          importance: 95, entity: { type: 'buyer-discovery', id: 'buyer-discovery' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'PARSE_INVALID_EVIDENCE') return []
      return [{
        candidateKey: `evidence-grounding-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'lieying-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When buyer discovery evidence is invalid or a company cannot be resolved, stop before writing a verified record, record why the company was rejected, and route the ambiguous identity to enrichment instead of inferring a contact from an unverified name or domain.',
        importance: 90, entity: { type: 'buyer-discovery', id: 'buyer-discovery' },
        outcome: 'FAILURE', evidenceRefs: [`run-summary:${input.summary.id}`],
        metadata: {
          sourceRunId: input.run.id,
          sourceFailureCode: input.summary.safeErrorCode,
          summaryContentHash: input.summary.contentHash,
        },
      }]
    },
  }
}
