// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'

import { archiveProduct, getProductDimensionScores, getProductProfileImages, listProductFiles, type ProductDimensionScores } from '@/lib/products/client'
import { CanonicalProductCard } from './CanonicalProductCard'
import { PRODUCT_RADAR_DIMENSIONS, type ProductRadarDimensionKey } from './ProductRadarChart'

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

/** 六维评分接口响应；null 表示该维度无数据（hasData=false），绝不写成 0 分。 */
function dimensionScores(values: Record<ProductRadarDimensionKey, number | null>): ProductDimensionScores {
  return {
    ok: true,
    productId: PRODUCT_ID,
    calculatedAt: NOW,
    overview: { label: '产品简介 / 产品定位', hasData: false, items: [] },
    materialSummary: { total: 1, parsed: 1 },
    dimensions: PRODUCT_RADAR_DIMENSIONS.map(({ key, label }) => ({
      key,
      label,
      score: values[key] ?? 0,
      hasData: values[key] !== null,
      reason: '',
      metrics: {
        itemCount: 0,
        substantiveItemCount: 0,
        evidenceBackedItemCount: 0,
        preciseEvidenceItemCount: 0,
        sourceFileCount: 0,
        averageContentLength: 0,
      },
    })),
  }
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

  it('六维评分只用雷达图表达，不再另挂一份逐维进度条', async () => {
    // 只有两维有数据——这就是资料库里绝大多数产品的真实样子。
    vi.mocked(getProductDimensionScores).mockResolvedValue(dimensionScores({
      advantages: 80, benefits: null, roles: null, scenarios: null, limits: null, credibility: 60,
    }))

    const { container } = render(
      <MemoryRouter>
        <CanonicalProductCard product={product} index={0} />
      </MemoryRouter>,
    )

    // 雷达图放大到占满整行并打开标签：六个维度的中文全称直接标在图上。
    await waitFor(() => expect(screen.getByLabelText('六维评分雷达图')).toBeTruthy())
    expect(screen.getByText('能力优势')).toBeTruthy()

    // 原来雷达图右侧那份「优势/收益/角色/场景/限制/依据」进度条列表已经删掉——
    // 同一份分数不在一张卡上画两遍，缩写标签和空轨道都不该再出现。
    expect(screen.queryByText('优势')).toBeNull()
    expect(screen.queryByText('依据')).toBeNull()
    expect(container.querySelector('ul')).toBeNull()
  })
})
