import { jobViewSchema } from '@aivoya/contracts/jobs'
import type { z } from 'zod'

import type { ApiClient, RequestControlOptions } from './client.js'

type JobView = z.output<typeof jobViewSchema>

export interface JobsClient {
  get(id: string, options?: RequestControlOptions): Promise<JobView>
}

export function createJobsClient(client: ApiClient): JobsClient {
  return {
    get: (id, options) => client.get(`/jobs/${encodeURIComponent(id)}`, jobViewSchema, { ...options, cache: 'no-store' }),
  }
}
