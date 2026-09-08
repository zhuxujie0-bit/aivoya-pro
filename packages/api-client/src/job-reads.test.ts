import { describe, expect, it, vi } from 'vitest'

import { createJobReadsClient } from './job-reads.js'

describe('JobReadsClient', () => {
  it('keeps the browser list client on the crypto-free job-read contract', async () => {
    const get = vi.fn(async () => ({ items: [] }))
    await createJobReadsClient({ get } as never).list({ limit: 50 })
    expect(get).toHaveBeenCalledWith('/jobs?limit=50', expect.anything(), expect.objectContaining({ cache: 'no-store' }))
  })
})
