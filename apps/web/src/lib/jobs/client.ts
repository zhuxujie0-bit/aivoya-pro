import { createJobReadsClient, type JobReadsClient } from '@aivoya/api-client/job-reads'
import { createApiClient } from '@aivoya/api-client/client'

export function createWebJobsClient(options: { apiBaseUrl?: string; fetchImpl?: typeof fetch } = {}): JobReadsClient {
  const configured = options.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL
  const origin = configured?.trim().replace(/\/+$/u, '') ?? ''
  const baseUrl = origin
    ? origin.endsWith('/api/v1') ? origin : `${origin}/api/v1`
    : '/api/v1'
  return createJobReadsClient(createApiClient({
    baseUrl,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  }))
}
