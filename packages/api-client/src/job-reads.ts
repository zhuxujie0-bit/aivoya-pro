import { jobListResponseSchema, type JobListQuery, type JobListResponse } from '@aivoya/contracts/job-reads'

import { appendQuery, type ApiClient, type RequestControlOptions } from './client.js'

export interface JobReadsClient {
  list(query?: Partial<JobListQuery>, options?: RequestControlOptions): Promise<JobListResponse>
}

export function createJobReadsClient(client: ApiClient): JobReadsClient {
  return {
    list: (query = {}, options) => client.get(
      appendQuery('/jobs', { limit: query.limit ?? 20 }),
      jobListResponseSchema,
      { ...options, cache: 'no-store' },
    ),
  }
}
