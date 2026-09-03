// Browser-safe agent identifiers. Kept apart from agent-runtime.ts, which pulls
// node:crypto and must never reach a browser bundle.
import { z } from 'zod'

export const AGENT_IDS = Object.freeze([
  'xiwei',
  'guanlan',
  'lieying',
  'zhiyin',
  'zhibi',
  'shouheng',
  'feishu',
  'fupan',
] as const)

export const AGENT_SKILL_IDS = Object.freeze([
  'xiwei/extract-product-evidence',
  'xiwei/build-product-profile',
  'xiwei/prepare-product-evidence',
  'xiwei/refresh-product-profile',
  'guanlan/research-target-market',
  'guanlan/design-buyer-search',
  'guanlan/monitor-market-signals',
  'lieying/discover-buyers',
  'lieying/verify-company-identity',
  'lieying/enrich-buyer-contacts',
  'zhiyin/score-buyer-opportunity',
  'zhiyin/qualify-buyer',
  'zhiyin/form-value-hypothesis',
  'zhibi/draft-outreach-message',
  'zhibi/draft-inbox-reply',
  'zhibi/manufacturing-export-sales-messaging',
  'zhibi/revise-content',
  'shouheng/validate-claims',
  'shouheng/preflight-action',
  'shouheng/open-review-gate',
  'feishu/schedule-approved-outreach',
  'feishu/execute-channel-send',
  'feishu/monitor-channel-risk',
  'fupan/classify-outcome',
  'fupan/attribute-outcomes',
  'fupan/propose-recalibration',
] as const)

export type AgentId = (typeof AGENT_IDS)[number]
export type AgentSkillId = (typeof AGENT_SKILL_IDS)[number]

export const agentIdSchema = z.enum(AGENT_IDS)
export const agentSkillIdSchema = z.enum(AGENT_SKILL_IDS)
