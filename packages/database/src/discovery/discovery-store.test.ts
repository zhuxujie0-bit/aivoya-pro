import { describe, expect, it } from 'vitest'

import { DiscoveryStore } from './discovery-store.js'

describe('DiscoveryStore', () => {
  it('exposes an explicit persistence boundary for canonical discovery artifacts', () => {
    expect(DiscoveryStore).toBeTypeOf('function')
  })

  it('exposes an exact candidate snapshot read boundary', () => {
    expect(DiscoveryStore.prototype.getCandidateSnapshot).toBeTypeOf('function')
  })
})
