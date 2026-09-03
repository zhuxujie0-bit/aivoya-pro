import {
  agentRunRecentResponseSchema,
  agentRunSummaryResponseSchema,
  type AgentRunReadStatus,
  type AgentRunRecentResponse,
  type AgentRunSummaryResponse,
} from '@aivoya/contracts/agent-runs'

import { appendQuery, type ApiClient, type RequestControlOptions } from './client.js'

export interface AgentRunListInput {
  readonly limit?: number
  readonly status?: AgentRunReadStatus
}

export interface AgentRunsClient {
  summary(options?: RequestControlOptions): Promise<AgentRunSummaryResponse>
  list(query?: AgentRunListInput, options?: RequestControlOptions): Promise<AgentRunRecentResponse>
}

export function createAgentRunsClient(client: ApiClient): AgentRunsClient {
  return {
    summary: (options = {}) => client.get(
      '/agent-runs/summary',
      agentRunSummaryResponseSchema,
      { ...options, cache: 'no-store' },
    ),
    list: (query = {}, options = {}) => client.get(
      appendQuery('/agent-runs', { limit: query.limit ?? 20, status: query.status }),
      agentRunRecentResponseSchema,
      { ...options, cache: 'no-store' },
    ),
  }
}
