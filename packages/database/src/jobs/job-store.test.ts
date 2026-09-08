import { describe, expect, it, vi } from 'vitest'

import { JobStore } from './job-store.js'

describe('JobStore.listView', () => {
  it('scopes the bounded query to the tenant and maps known product/asset relations', async () => {
    const findMany = vi.fn(async () => [{
      id: '11111111-1111-4111-8111-111111111111',
      type: 'product.parse.v1',
      status: 'RUNNING',
      progress: 42,
      errorCode: null,
      createdAt: new Date('2026-09-08T10:00:00.000Z'),
      updatedAt: new Date('2026-09-08T10:01:00.000Z'),
      result: null,
      parseJob: { productId: '22222222-2222-4222-8222-222222222222', productFileId: '33333333-3333-4333-8333-333333333333' },
      generationRecord: null,
    }])
    const store = new JobStore({} as never, {} as never)
    const result = await store.listView({ backgroundJob: { findMany } } as never, '44444444-4444-4444-8444-444444444444', 50)

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: '44444444-4444-4444-8444-444444444444', NOT: { type: { startsWith: 'agent.' } } },
      take: 50,
    }))
    expect(result.items[0]).toMatchObject({
      type: 'product.parse.v1',
      productId: '22222222-2222-4222-8222-222222222222',
      productFileId: '33333333-3333-4333-8333-333333333333',
      assetId: null,
    })
  })
})
