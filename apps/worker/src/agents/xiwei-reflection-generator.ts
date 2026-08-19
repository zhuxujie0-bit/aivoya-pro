import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createXiweiReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'xiwei-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human revises extracted product knowledge, identify the corrected field and verify the analogous value against the current product Evidence before accepting it.',
          importance: 95, entity: { type: 'product-category', id: 'product-analysis' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'PARSE_INVALID_EVIDENCE') return []
      return [{
        candidateKey: `evidence-grounding-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'xiwei-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When product extraction evidence is invalid or insufficient, stop the conclusion and verify each value against the current product Evidence before committing knowledge.',
        importance: 90, entity: { type: 'product-category', id: 'product-analysis' },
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
