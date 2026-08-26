import type { AgentReflectionGenerator } from './agent-run-reflection.js'

export function createFeishuReflectionGenerator(): AgentReflectionGenerator {
  return {
    async generate(input) {
      if (input.eligibilityCode === 'HUMAN_CORRECTION') {
        return [{
          candidateKey: `human-correction-${input.summary.contentHash.slice(0, 16)}`,
          admissionRuleId: 'feishu-run-reflection', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
          transferableGuidance: 'When a human intervenes on a scheduled or in-flight send, record the channel-health or deliverability signal that motivated it and apply the same hold before executing analogous sends on that channel.',
          importance: 95, entity: { type: 'outreach-execution', id: 'outreach-execution' },
          outcome: 'SUCCESS', evidenceRefs: [`run-summary:${input.summary.id}`],
          metadata: { sourceRunId: input.run.id, summaryContentHash: input.summary.contentHash },
        }]
      }
      if (input.summary.safeErrorCode !== 'CHANNEL_SEND_HELD') return []
      return [{
        candidateKey: `send-hold-${input.summary.contentHash.slice(0, 16)}`,
        admissionRuleId: 'feishu-run-reflection', scope: 'AGENT', reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When a send is held for channel health or deliverability risk, capture the triggering signal so future sends on the same channel fail closed until provider acceptance and account health are confirmed.',
        importance: 90, entity: { type: 'outreach-execution', id: 'outreach-execution' },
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
