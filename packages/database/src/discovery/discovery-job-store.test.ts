import { describe, expect, it } from 'vitest'

import { DiscoveryJobStore } from './discovery-job-store.js'

describe('DiscoveryJobStore', () => {
  it('exposes a dedicated durable buyer discovery job boundary', () => {
    expect(DiscoveryJobStore).toBeTypeOf('function')
  })
})
