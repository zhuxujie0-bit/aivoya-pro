// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProductFileView } from '@/lib/products/client'
import { ProductFilesPreview } from './ProductFilesPreview'

afterEach(() => {
  cleanup()
})

function file(overrides: Partial<ProductFileView> & { id: string; kind: ProductFileView['kind'] }): ProductFileView {
  return {
    productId: 'p1',
    originalName: 'file.pdf',
    mimeType: 'application/pdf',
    size: '10',
    sha256: 'a'.repeat(64),
    status: 'PARSED',
    createdAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('ProductFilesPreview', () => {
  it('没有可见资料时不渲染任何东西', () => {
    const { container } = render(<ProductFilesPreview files={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('已删除的资料不计入预览', () => {
    const { container } = render(<ProductFilesPreview files={[file({ id: '1', kind: 'DOCUMENT', status: 'DELETED' })]} />)
    expect(container.innerHTML).toBe('')
  })

  it('按类型分组显示数量', () => {
    render(<ProductFilesPreview files={[
      file({ id: '1', kind: 'DOCUMENT' }),
      file({ id: '2', kind: 'DOCUMENT' }),
      file({ id: '3', kind: 'IMAGE' }),
    ]} />)
    expect(screen.getByText('文档')).toBeTruthy()
    expect(screen.getByText('×2')).toBeTruthy()
    expect(screen.getByText('图片')).toBeTruthy()
  })

  it('超过 maxTiles 的类型合并进 +N', () => {
    render(<ProductFilesPreview maxTiles={2} files={[
      file({ id: '1', kind: 'DOCUMENT' }),
      file({ id: '2', kind: 'IMAGE' }),
      file({ id: '3', kind: 'VIDEO' }),
      file({ id: '4', kind: 'ARCHIVE' }),
    ]} />)
    expect(screen.getByText('文档')).toBeTruthy()
    expect(screen.getByText('图片')).toBeTruthy()
    expect(screen.queryByText('视频')).toBeNull()
    expect(screen.getByText('+2')).toBeTruthy()
  })
})
