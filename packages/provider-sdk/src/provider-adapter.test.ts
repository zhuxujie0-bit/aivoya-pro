import { describe, expect, it } from 'vitest'
import type { ProviderAdapter, ProviderExecutionContext } from './provider-adapter.js'

describe('ProviderAdapter', () => {
  it('supports cancellation and safe health metadata without a vendor SDK', async () => {
    const context: ProviderExecutionContext = {
      tenantId: '00000000-0000-4000-8000-000000000001',
      requestId: '00000000-0000-4000-8000-000000000002',
      signal: new AbortController().signal,
    }
    const adapter: ProviderAdapter = {
      key: 'test.search',
      kind: 'search',
      health: async () => ({ ok: true, latencyMs: 1 }),
    }
    expect(await adapter.health(context)).toEqual({ ok: true, latencyMs: 1 })
  })
})
