// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import { getProduct, listProductFiles, listProductParseJobs } from '@/lib/products/client'
import ProductDetail from './ProductDetail'

vi.mock('@/lib/products/client', () => ({
  getProduct: vi.fn(),
  listProductFiles: vi.fn(),
  listProductParseJobs: vi.fn(),
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '22222222-2222-4222-8222-222222222222'
const JOB_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-09-02T08:00:00.000Z'

beforeEach(() => {
  vi.mocked(getProduct).mockResolvedValue({
    id: PRODUCT_ID,
    name: '精密齿板',
    description: '产品说明',
    status: 'ACTIVE',
    knowledgePointCount: 0,
    sourceFileCount: 1,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  })
  vi.mocked(listProductFiles).mockResolvedValue({
    items: [{ id: FILE_ID, productId: PRODUCT_ID, originalName: 'manual.pdf' } as never],
    nextCursor: null,
  })
  vi.mocked(listProductParseJobs).mockResolvedValue({
    items: [{
      id: JOB_ID,
      type: 'product.prepare-evidence.v2',
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
      result: {
        productId: PRODUCT_ID,
        productFileId: FILE_ID,
        sourceFileSha256: 'a'.repeat(64),
        businessOutcome: 'NEEDS_VISION',
        profiles: ['METADATA', 'TABLE', 'TEXT'],
        blockCount: 0,
      },
    } as never],
    nextCursor: null,
  })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('ProductDetail canonical product evidence', () => {
  it('loads the real product, parse job outcome, and evidence panel for a canonical product id', async () => {
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('精密齿板')).toBeTruthy()
    expect(screen.getByText('正在读取图片内容')).toBeTruthy()
    expect(screen.getByText('资料读取结果')).toBeTruthy()
    expect(screen.getByText(/manual\.pdf/)).toBeTruthy()
  })
})
