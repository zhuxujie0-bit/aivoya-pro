// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'

import { archiveProduct, getProductDimensionScores, getProductProfileImages, listProductFiles } from '@/lib/products/client'
import { CanonicalProductCard } from './CanonicalProductCard'

vi.mock('@/lib/products/client', () => ({
  archiveProduct: vi.fn(),
  getProductDimensionScores: vi.fn(),
  getProductProfileImages: vi.fn(),
  listProductFiles: vi.fn(),
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const NOW = '2026-09-02T08:00:00.000Z'
const product = {
  id: PRODUCT_ID,
  name: '精密齿板',
  description: null,
  status: 'ACTIVE' as const,
  knowledgePointCount: 3,
  sourceFileCount: 1,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
}

beforeEach(() => {
  vi.mocked(archiveProduct).mockResolvedValue(product)
  vi.mocked(listProductFiles).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(getProductDimensionScores).mockRejectedValue(new Error('评分读取失败'))
  vi.mocked(getProductProfileImages).mockRejectedValue(new Error('图片读取失败'))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CanonicalProductCard', () => {
  it('archives the product after confirmation and refreshes the product list', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')

    render(
      <MemoryRouter>
        <CanonicalProductCard product={product} index={0} />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: '删除 精密齿板' }))

    expect(confirm).toHaveBeenCalledWith('确定删除该产品？')
    await waitFor(() => expect(archiveProduct).toHaveBeenCalledWith(PRODUCT_ID))
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'aivoya:product-created' }))
  })
})
