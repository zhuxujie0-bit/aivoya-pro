import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createFupanReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'fupan-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human revises an outcome classification or attribution, identify which loop signal (reply-rate, segment, offer, or step) was corrected and re-verify the analogous attribution against the current outcome Evidence before reusing it.',
          importance: 95, entity: { type: 'outcome-analysis', id: 'outcome-analysis' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'PARSE_INVALID_EVIDENCE') return []
      return [{
        candidateKey: `evidence-grounding-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'fupan-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When outcome-review evidence is invalid or insufficient, stop the attribution conclusion and re-ground each reply-rate pattern and what-worked/failed claim against the current outcome Evidence before committing a recalibration.',
        importance: 90, entity: { type: 'outcome-analysis', id: 'outcome-analysis' },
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
