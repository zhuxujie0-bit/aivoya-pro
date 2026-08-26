import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createGuanlanReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'guanlan-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human revises a target-market or buyer-search decision, identify which market signal or search term was corrected and re-verify the analogous choice against the current market Evidence before reusing it.',
          importance: 95, entity: { type: 'market-research', id: 'market-research' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'PARSE_INVALID_EVIDENCE') return []
      return [{
        candidateKey: `evidence-grounding-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'guanlan-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When market-research evidence is invalid or insufficient, stop the strategy conclusion and re-ground each target market, keyword, and timing signal against the current market Evidence before committing it.',
        importance: 90, entity: { type: 'market-research', id: 'market-research' },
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
