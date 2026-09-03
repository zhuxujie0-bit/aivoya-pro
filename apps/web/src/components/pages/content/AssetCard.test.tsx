// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ContentAsset } from './data'
import { AssetCard } from './AssetCard'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  return {
    motion: new Proxy({}, {
      get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
        for (const key of ['initial', 'animate', 'transition', 'layout']) delete props[key]
        return React.createElement(String(tag), props, children as React.ReactNode)
      },
    }),
  }
})

const asset: ContentAsset = {
  id: 'asset-1', type: 'copy', title: '英文资产', channel: 'general', market: '全球', language: '英语',
  usage: 0, perf: '暂无数据', adoption: 0, updated: '2026-09-03', evidence: [], created: '2026-09-03',
}

describe('AssetCard', () => {
  it('opens preview from the card body and renders a fixed missing-cover placeholder', () => {
    const onPreview = vi.fn()
    render(
      <AssetCard
        asset={asset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={onPreview}
        onArchive={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('article'))

    expect(onPreview).toHaveBeenCalledWith(asset)
    expect(screen.getByText('暂无预览图')).toBeTruthy()
    expect(screen.getByText('en-US')).toBeTruthy()
    expect(screen.getByRole('article').className).toContain('h-full')
  })

  it('点击图片打开 lightbox，Esc 关闭且不打开资产抽屉', () => {
    const onPreview = vi.fn()
    const imageAsset = { ...asset, type: 'image' as const, cover: '/api/v1/content-assets/artifacts/image-1/content' }
    render(
      <AssetCard
        asset={imageAsset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={onPreview}
        onArchive={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('img', { name: imageAsset.title }))

    expect(screen.getByRole('dialog', { name: '图片预览' })).toBeTruthy()
    expect(onPreview).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '图片预览' })).toBeNull()
  })
})
