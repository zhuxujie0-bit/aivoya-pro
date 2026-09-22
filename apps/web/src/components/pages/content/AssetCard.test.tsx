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
  it('封面地址过期时先重签一次，拿到新地址即恢复，不直接翻成"图片暂时无法加载"', async () => {
    // asset.cover 是有时效的签名地址，列表进入页面时一次性为每张海报签好。页面停留久一点
    // 它就会过期，卡片直接显示"图片暂时无法加载"——而用户手动刷新整页之后又好了
    // （铭哥 2026-09-22 实测），说明图片本身在，只是那把钥匙过期了。
    // 既然刷新页面能解决，就不该要求用户去刷新。
    const getAssetDownload = vi.fn(async () => ({ url: 'https://cdn.test/fresh-signed-url' }))
    const onCoverRefreshed = vi.fn()
    const onImageError = vi.fn()
    const poster: ContentAsset = {
      ...asset, id: 'poster-1', type: 'poster', title: '海报资产',
      cover: 'https://cdn.test/expired-signed-url',
    }

    render(
      <AssetCard
        asset={poster} index={0} selected={false}
        onPreview={() => {}} onDelete={() => {}}
        onImageError={onImageError}
        onCoverRefreshed={onCoverRefreshed}
        assetClient={{ getAssetDownload } as never}
      />,
    )
    fireEvent.error(screen.getByRole('img', { name: '海报资产' }))

    await vi.waitFor(() => expect(onCoverRefreshed).toHaveBeenCalledWith(poster, 'https://cdn.test/fresh-signed-url'))
    // 重签成功就不该报失败——这正是用户看到"刷新一下又好了"的那一步，现在自动完成。
    expect(onImageError).not.toHaveBeenCalled()
    expect(screen.queryByText('图片暂时无法加载')).toBeNull()
  })

  it('重签之后仍然失败才认定图片真的加载不了', async () => {
    const getAssetDownload = vi.fn(async () => { throw new Error('gone') })
    const onImageError = vi.fn()
    const poster: ContentAsset = {
      ...asset, id: 'poster-2', type: 'poster', title: '海报资产',
      cover: 'https://cdn.test/expired-signed-url',
    }

    render(
      <AssetCard
        asset={poster} index={0} selected={false}
        onPreview={() => {}} onDelete={() => {}}
        onImageError={onImageError}
        assetClient={{ getAssetDownload } as never}
      />,
    )
    fireEvent.error(screen.getByRole('img', { name: '海报资产' }))

    await vi.waitFor(() => expect(onImageError).toHaveBeenCalled())
    expect(await screen.findByText('图片暂时无法加载')).toBeTruthy()
  })

  it('语言显示中文名，不显示语言代码', () => {
    // mapCanonicalAsset 早就把语言统一成中文名了，但这张卡自己还留着第二份
    // displayLanguage，会把「英语」又转回 en-US——于是映射函数的单测全绿，
    // 界面上照旧是代码。这条断言看的是渲染结果，不是映射函数的返回值。
    render(
      <AssetCard
        asset={asset} index={0} selected={false}
        onToggleSelect={() => {}} onPreview={() => {}} onArchive={() => {}} onDelete={() => {}}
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
        onArchive={() => {}} onDelete={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('article'))

    expect(onPreview).toHaveBeenCalledWith(asset)
    expect(screen.getByText('暂无预览图')).toBeTruthy()
    expect(screen.getByText('英语')).toBeTruthy()
    expect(screen.getByRole('article').className).toContain('h-full')
  })

  it('删除按钮在卡体内常驻、与标题同行，且卡片上没有 hover 遮罩', () => {
    // 版式对齐产品卡（CanonicalProductCard）：删除按钮不再浮在封面图上，而是和标题同一行；
    // 同时 hover 才升起的「预览 / 归档」遮罩整条撤掉，卡片只剩「点卡片=预览」和「删除」两条路径。
    const onDelete = vi.fn()
    const onPreview = vi.fn()
    render(
      <AssetCard
        asset={asset} index={0} selected={false}
        onToggleSelect={() => {}} onPreview={onPreview} onArchive={() => {}} onDelete={onDelete}
      />,
    )

    // 遮罩上的两个入口都不存在了（归档入口收敛到批量操作条，预览等同于点卡片本体）。
    expect(screen.queryByRole('button', { name: '归档' })).toBeNull()
    expect(screen.queryByTitle('归档')).toBeNull()
    expect(screen.queryByTitle('预览')).toBeNull()
    expect(document.querySelector('.group-hover\\:translate-y-0')).toBeNull()

    // 删除按钮未悬停即可见，且位于卡体（标题所在的容器）内，不在封面区。
    const deleteButton = screen.getByRole('button', { name: '删除「英文资产」' })
    expect(deleteButton.className).not.toMatch(/opacity-0|group-hover/)
    expect(deleteButton.className).toContain('h-[22px]')
    const heading = screen.getByRole('heading', { name: '英文资产' })
    expect(heading.parentElement?.contains(deleteButton)).toBe(true)

    // 点删除不应顺带触发卡片本体的 onPreview。
    fireEvent.click(deleteButton)
    expect(onDelete).toHaveBeenCalledWith(asset)
    expect(onPreview).not.toHaveBeenCalled()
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
        onArchive={() => {}} onDelete={() => {}}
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
        onArchive={() => {}} onDelete={() => {}}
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
        onArchive={() => {}} onDelete={() => {}}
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
        onArchive={() => {}} onDelete={() => {}}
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
        onArchive={() => {}} onDelete={() => {}}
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
        onArchive={() => {}} onDelete={() => {}}
        assetClient={{ getAssetDownload }}
      />,
    )

    expect(getAssetDownload).not.toHaveBeenCalled()
    expect(screen.getByText('暂无预览图')).toBeTruthy()
  })
})
