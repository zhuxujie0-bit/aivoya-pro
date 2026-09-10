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
    const productFindMany = vi.fn(async () => [{ id: '22222222-2222-4222-8222-222222222222', name: '智能传感器' }])
    const productFileFindMany = vi.fn(async () => [{ id: '33333333-3333-4333-8333-333333333333', originalName: 'manual.pdf' }])
    const result = await store.listView({ backgroundJob: { findMany }, product: { findMany: productFindMany }, productFile: { findMany: productFileFindMany } } as never, '44444444-4444-4444-8444-444444444444', 50)

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: '44444444-4444-4444-8444-444444444444', NOT: { type: { startsWith: 'agent.' } } },
      take: 50,
    }))
    expect(result.items[0]).toMatchObject({
      type: 'product.parse.v1',
      productId: '22222222-2222-4222-8222-222222222222',
      productName: '智能传感器',
      productFileId: '33333333-3333-4333-8333-333333333333',
      sourceFileName: 'manual.pdf',
      assetId: null,
    })
    expect(productFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: '44444444-4444-4444-8444-444444444444', id: { in: ['22222222-2222-4222-8222-222222222222'] } } }))
    expect(productFileFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: '44444444-4444-4444-8444-444444444444', id: { in: ['33333333-3333-4333-8333-333333333333'] } } }))
  })

  it('recovers the frozen product association for a pending text generation', async () => {
    const findMany = vi.fn(async () => [{
      id: '55555555-5555-4555-8555-555555555555',
      type: 'content.generate-text.v1',
      status: 'RUNNING',
      progress: 8,
      errorCode: null,
      createdAt: new Date('2026-09-08T10:00:00.000Z'),
      updatedAt: new Date('2026-09-08T10:01:00.000Z'),
      result: null,
      parseJob: null,
      generationRecord: {
        requestSnapshot: { request: { productId: '66666666-6666-4666-8666-666666666666' } },
        assetVersion: null,
      },
    }])
    const store = new JobStore({} as never, {} as never)

    const result = await store.listView({
      backgroundJob: { findMany },
      product: { findMany: vi.fn(async () => [{ id: '66666666-6666-4666-8666-666666666666', name: '工业网关' }]) },
      productFile: { findMany: vi.fn(async () => []) },
    } as never, '44444444-4444-4444-8444-444444444444', 20)

    expect(result.items[0]?.productId).toBe('66666666-6666-4666-8666-666666666666')
    expect(result.items[0]?.productName).toBe('工业网关')
    expect(result.items[0]?.assetId).toBeNull()
  })
})
