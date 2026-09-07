// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

afterEach(cleanup)

const asset: ContentAsset = {
  id: 'asset-1', type: 'copy', title: '英文资产', channel: 'general', market: '全球', language: '英语',
  usage: 0, perf: '暂无数据', adoption: 0, updated: '2026-09-03', evidence: [], created: '2026-09-03',
}

describe('AssetCard', () => {
  it('语言显示中文名，不显示语言代码', () => {
    // mapCanonicalAsset 早就把语言统一成中文名了，但这张卡自己还留着第二份
    // displayLanguage，会把「英语」又转回 en-US——于是映射函数的单测全绿，
    // 界面上照旧是代码。这条断言看的是渲染结果，不是映射函数的返回值。
    render(
      <AssetCard
        asset={asset} index={0} selected={false}
        onToggleSelect={() => {}} onPreview={() => {}} onArchive={() => {}}
      />,
    )
    expect(screen.getByText('英语')).toBeTruthy()
    expect(document.body.textContent).not.toContain('en-US')
  })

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
    expect(screen.getByText('英语')).toBeTruthy()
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

  it('回归：手册卡有生成封面图时，点击封面仍走 onPreview 打开抽屉，不进 lightbox', () => {
    // 根因：旧逻辑只看「有没有 cover」决定要不要开 lightbox，document 类资产也可能带
    // generatedImageArtifactId 生成的封面缩略图，于是点手册卡封面被误判成打开图片 lightbox
    // 而不是内嵌 PDF 的抽屉。
    const onPreview = vi.fn()
    const manualAsset = {
      ...asset, type: 'document' as const, mimeType: 'application/pdf',
      cover: '/api/v1/content-assets/artifacts/manual-cover/content',
    }
    render(
      <AssetCard
        asset={manualAsset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={onPreview}
        onArchive={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('img', { name: manualAsset.title }))

    expect(screen.queryByRole('dialog', { name: '图片预览' })).toBeNull()
    expect(onPreview).toHaveBeenCalledWith(manualAsset)
  })

  it('数字人/视频卡没有生成封面时，用 mp4 首帧兜底渲染 <video> 封面（inline 签名 URL）', async () => {
    const getAssetDownload = vi.fn().mockResolvedValue({ url: 'https://signed.test/dh-video', expiresAt: '2026-09-03T00:00:00Z' })
    const dhAsset = { ...asset, id: 'dh-1', type: 'dh' as const, mimeType: 'video/mp4' }
    render(
      <AssetCard
        asset={dhAsset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={() => {}}
        onArchive={() => {}}
        assetClient={{ getAssetDownload }}
      />,
    )

    const video = await screen.findByLabelText(`${dhAsset.title} 封面`) as HTMLVideoElement
    expect(video.getAttribute('src')).toBe('https://signed.test/dh-video')
    expect(video.getAttribute('preload')).toBe('metadata')
    expect(video.muted).toBe(true)
    expect(video.hasAttribute('autoplay')).toBe(false)
    expect(getAssetDownload).toHaveBeenCalledWith(dhAsset.id, expect.anything(), 'inline')
    expect(screen.queryByText('暂无预览图')).toBeNull()
  })

  it('竖版图片封面：naturalWidth/Height 到达后从 cover 切到 contain-blur + 模糊铺底层', () => {
    const onPreview = vi.fn()
    const portraitAsset = { ...asset, type: 'image' as const, cover: '/api/v1/content-assets/artifacts/portrait-1/content' }
    render(
      <AssetCard
        asset={portraitAsset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={onPreview}
        onArchive={() => {}}
      />,
    )

    const foreground = screen.getByRole('img', { name: portraitAsset.title }) as HTMLImageElement
    // 元数据到达前维持现有 cover 表现，避免闪烁：此时页面上只有前景这一张 img。
    expect(document.querySelectorAll('img').length).toBe(1)
    expect(foreground.className).toContain('object-cover')

    Object.defineProperty(foreground, 'naturalWidth', { value: 1080, configurable: true })
    Object.defineProperty(foreground, 'naturalHeight', { value: 1920, configurable: true })
    fireEvent.load(foreground)

    const backdrop = document.querySelector('img[aria-hidden="true"]') as HTMLImageElement
    expect(backdrop).toBeTruthy()
    expect(backdrop.className).toContain('blur')
    expect(backdrop.getAttribute('src')).toBe(portraitAsset.cover)
    const updatedForeground = screen.getByRole('img', { name: portraitAsset.title })
    expect(updatedForeground.className).toContain('object-contain')
  })

  it('竖版数字人视频封面：videoWidth/Height 到达后切到 contain-blur + 模糊铺底视频层', async () => {
    const getAssetDownload = vi.fn().mockResolvedValue({ url: 'https://signed.test/dh-portrait', expiresAt: '2026-09-03T00:00:00Z' })
    const dhAsset = { ...asset, id: 'dh-3', type: 'dh' as const, mimeType: 'video/mp4' }
    render(
      <AssetCard
        asset={dhAsset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={() => {}}
        onArchive={() => {}}
        assetClient={{ getAssetDownload }}
      />,
    )

    const foreground = await screen.findByLabelText(`${dhAsset.title} 封面`) as HTMLVideoElement
    expect(foreground.className).toContain('object-cover')

    Object.defineProperty(foreground, 'videoWidth', { value: 1080, configurable: true })
    Object.defineProperty(foreground, 'videoHeight', { value: 1920, configurable: true })
    fireEvent.loadedMetadata(foreground)

    const backdrop = document.querySelector('video[aria-hidden="true"]') as HTMLVideoElement
    expect(backdrop).toBeTruthy()
    expect(backdrop.className).toContain('blur')
    const updatedForeground = await screen.findByLabelText(`${dhAsset.title} 封面`)
    expect(updatedForeground.className).toContain('object-contain')
  })

  it('已归档资产不请求 mp4 首帧签名 URL，维持占位', () => {
    const getAssetDownload = vi.fn()
    const archivedAsset = {
      ...asset, id: 'dh-2', type: 'dh' as const, mimeType: 'video/mp4', assetStatus: 'ARCHIVED' as const,
    }
    render(
      <AssetCard
        asset={archivedAsset}
        index={0}
        selected={false}
        onToggleSelect={() => {}}
        onPreview={() => {}}
        onArchive={() => {}}
        assetClient={{ getAssetDownload }}
      />,
    )

    expect(getAssetDownload).not.toHaveBeenCalled()
    expect(screen.getByText('暂无预览图')).toBeTruthy()
  })
})
