import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createShouhengReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'shouheng-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human overturns a compliance decision, record which claim or policy triggered the change and re-check the analogous claim against current evidence and approved-claim policy before clearing it.',
          importance: 95, entity: { type: 'compliance-review', id: 'compliance-review' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'COMPLIANCE_CHECK_FAILED') return []
      return [{
        candidateKey: `compliance-stop-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'shouheng-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When a compliance check fails closed, capture the failing claim or policy so future preflight fails fast on the same pattern and routes it to human review instead of approving.',
        importance: 90, entity: { type: 'compliance-review', id: 'compliance-review' },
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
