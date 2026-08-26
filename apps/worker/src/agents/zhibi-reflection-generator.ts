import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createZhibiReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'zhibi-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human rewrites drafted outreach or a reply, identify which phrasing, claim, or CTA was changed and only reuse wording that traces back to cited evidence and approved claims.',
          importance: 95, entity: { type: 'content-drafting', id: 'content-drafting' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'CONTENT_REJECTED_BY_REVIEW') return []
      return [{
        candidateKey: `content-rejection-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'zhibi-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When a draft is rejected in review, capture the rejected phrasing or CTA and avoid reusing it; rebuild the message from cited evidence and approved claims before resubmitting.',
        importance: 90, entity: { type: 'content-drafting', id: 'content-drafting' },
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
