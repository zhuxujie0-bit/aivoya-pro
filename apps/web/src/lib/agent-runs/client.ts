import {
  createAgentRunsClient,
  createApiClient,
  type AgentRunsClient,
} from '@aivoya/api-client'

export interface WebAgentRunsClientOptions {
  readonly apiBaseUrl?: string
  readonly fetchImpl?: typeof fetch
}

export function createWebAgentRunsClient(
  options: WebAgentRunsClientOptions = {},
): AgentRunsClient {
  const configured = options.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL
  const origin = configured?.trim().replace(/\/+$/u, '') ?? ''
  const baseUrl = origin
    ? origin.endsWith('/api/v1') ? origin : `${origin}/api/v1`
    : '/api/v1'
  return createAgentRunsClient(createApiClient({
    baseUrl,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  }))
}
