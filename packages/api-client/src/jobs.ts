import { jobListResponseSchema, type JobListQuery, type JobListResponse } from '@aivoya/contracts/job-reads'
import { jobViewSchema } from '@aivoya/contracts/jobs'
import type { z } from 'zod'

import { appendQuery, type ApiClient, type RequestControlOptions } from './client.js'

type JobView = z.output<typeof jobViewSchema>

export interface JobsClient {
  get(id: string, options?: RequestControlOptions): Promise<JobView>
  list(query?: Partial<JobListQuery>, options?: RequestControlOptions): Promise<JobListResponse>
}

export function createJobsClient(client: ApiClient): JobsClient {
  return {
    get: (id, options) => client.get(`/jobs/${encodeURIComponent(id)}`, jobViewSchema, { ...options, cache: 'no-store' }),
    list: (query = {}, options) => client.get(
      appendQuery('/jobs', { limit: query.limit ?? 20 }),
      jobListResponseSchema,
      { ...options, cache: 'no-store' },
    ),
  }
}
