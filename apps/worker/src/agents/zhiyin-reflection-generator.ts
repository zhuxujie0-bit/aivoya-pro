import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createZhiyinReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'zhiyin-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human overturns a qualification decision, identify which hard gate (product, identity, contact, suppression, or compliance) was misapplied and re-verify that gate against the current evidence snapshot before letting a total score change the qualification state.',
          importance: 95, entity: { type: 'buyer-qualification', id: 'buyer-qualification' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'PARSE_INVALID_EVIDENCE') return []
      return [{
        candidateKey: `evidence-grounding-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'zhiyin-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When scoring evidence is stale, contradictory, or insufficient, do not activate the score or advance the lead to outreach; record which hard gate failed and the rejection reason, and preserve the deterministic calculation and evidence snapshot for human comparison.',
        importance: 90, entity: { type: 'buyer-qualification', id: 'buyer-qualification' },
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
