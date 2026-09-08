import { describe, expect, it, vi } from 'vitest'

import { createJobsClient } from './jobs.js'

describe('JobsClient list', () => {
  it('requests a bounded recent job list with no-store cache', async () => {
    const get = vi.fn(async () => ({ items: [] }))
    const client = createJobsClient({ get } as never)

    await client.list({ limit: 50 })

    expect(get).toHaveBeenCalledWith('/jobs?limit=50', expect.anything(), expect.objectContaining({ cache: 'no-store' }))
  })
})
