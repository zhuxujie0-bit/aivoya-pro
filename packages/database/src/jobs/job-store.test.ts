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

describe('JobStore.cancel', () => {
  const tenantId = '44444444-4444-4444-8444-444444444444'
  const jobId = '11111111-1111-4111-8111-111111111111'
  const view = {
    id: jobId,
    type: 'content.generate-text.v1',
    status: 'CANCELLED',
    generation: 0,
    attemptCount: 0,
    progress: 10,
    result: null,
    errorCode: 'CANCELLED_BY_USER',
    createdAt: new Date('2026-09-08T10:00:00.000Z'),
    updatedAt: new Date('2026-09-08T10:01:00.000Z'),
  }

  const noImageProgress = { findFirst: vi.fn(async () => null) }

  it('atomically flips ACCEPTED/QUEUED/RUNNING to CANCELLED via updateMany', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }))
    const findFirst = vi.fn()
    const findUniqueOrThrow = vi.fn(async () => view)
    const store = new JobStore({} as never, {} as never)

    const result = await store.cancel({
      backgroundJob: { updateMany, findFirst, findUniqueOrThrow },
      systemEvent: noImageProgress,
    } as never, { tenantId, jobId })

    expect(updateMany).toHaveBeenCalledWith({
      where: { tenantId, id: jobId, status: { in: ['ACCEPTED', 'QUEUED', 'RUNNING'] } },
      data: expect.objectContaining({ status: 'CANCELLED', errorCode: 'CANCELLED_BY_USER', heartbeatAt: null }),
    })
    // transitioned 是调用方释放配额的判据：真的翻了状态才该 release。
    expect(result).toMatchObject({ view: { id: jobId, status: 'CANCELLED' }, transitioned: true })
  })

  it('is idempotent: an already-terminal job is returned unchanged, not an error', async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }))
    const findFirst = vi.fn(async () => ({ id: jobId }))
    const findUniqueOrThrow = vi.fn(async () => ({ ...view, status: 'SUCCEEDED', errorCode: null }))
    const store = new JobStore({} as never, {} as never)

    const result = await store.cancel({
      backgroundJob: { updateMany, findFirst, findUniqueOrThrow },
      systemEvent: noImageProgress,
    } as never, { tenantId, jobId })

    // 断言的是行为——已终态原样返回、不报错；至于内部查了几次库是实现细节，不钉死。
    // transitioned=false 同时保证调用方不会去释放一笔已被 worker 结算的预留。
    expect(result).toMatchObject({ view: { status: 'SUCCEEDED' }, transitioned: false })
  })

  it('rejects a job that does not belong to the tenant (or does not exist) with the same not-found shape as getView', async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }))
    const findFirst = vi.fn(async () => null)
    const notFound = Object.assign(new Error('not found'), { code: 'P2025' })
    const findUniqueOrThrow = vi.fn(async () => { throw notFound })
    const store = new JobStore({} as never, {} as never)

    await expect(store.cancel({
      backgroundJob: { updateMany, findFirst, findUniqueOrThrow },
      systemEvent: noImageProgress,
    } as never, { tenantId, jobId })).rejects.toMatchObject({ code: 'P2025' })
  })
})
