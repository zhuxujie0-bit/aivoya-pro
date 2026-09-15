// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import type { ContentAsset } from './data'
import { AssetPreviewDrawer } from './AssetPreviewDrawer'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  return { motion: new Proxy({}, { get: (_t, tag) => ({ children, ...props }: Record<string, unknown>) => React.createElement(String(tag), props, children as React.ReactNode) }) }
})
vi.mock('recharts', () => ({ Bar: () => null, BarChart: ({ children }: { children: React.ReactNode }) => children, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => children }))

const base: ContentAsset = {
  id: '11111111-1111-4111-8111-111111111111', type: 'poster', title: '海报',
  channel: 'general', market: '德国', language: 'de', productId: '22222222-2222-4222-8222-222222222222',
  usage: 0, perf: '海报', adoption: 0, updated: '2026-09-01', evidence: [], created: '2026-09-01',
  assetKind: 'POSTER', assetStatus: 'APPROVED', assetVersion: 1, mimeType: 'image/png', archiveRestoreKnown: true,
}
afterEach(cleanup)

describe('AssetPreviewDrawer canonical preview', () => {
  it('requests and renders a signed image plus download link', async () => {
    const getAssetDownload = vi.fn().mockResolvedValue({ url: 'https://signed.test/image', expiresAt: '2026-09-01T09:00:00Z' })
    const onDownload = vi.fn()
    render(<MemoryRouter><AssetPreviewDrawer asset={{ ...base, language: '英语' }} onClose={() => {}} onToast={() => {}} onDownload={onDownload} assetClient={{ getAssetDownload }} productNames={{ [base.productId!]: '齿轮产品' }} /></MemoryRouter>)
    expect((await screen.findByRole('img', { name: '海报' })).getAttribute('src')).toBe('https://signed.test/image')
    const download = screen.getByRole('link', { name: '下载文件' })
    expect(download.getAttribute('href')).toBe('https://signed.test/image')
    // 这张抽屉曾经藏着第三份 displayLanguage，把上游统一好的「英语」又转回 en-US。
    // 断言看渲染结果并显式否掉旧行为，映射函数的单测拦不住这类下游反转。
    expect(screen.getByText('英语')).toBeTruthy()
    expect(document.body.textContent).not.toContain('en-US')
    // 资产状态过去只映射了 ARCHIVED，其余枚举原样显示给用户。
    expect(screen.getByText('已通过')).toBeTruthy()
    expect(document.body.textContent).not.toContain('APPROVED')
    fireEvent.click(download)
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ id: base.id }))
    expect(screen.getByText('通用')).toBeTruthy()
    expect(screen.getByText('齿轮产品')).toBeTruthy()
    expect(screen.queryByText('执笔')).toBeNull()
    // 第三轮修复：归档之后用户没有入口能再看到归档资产（已归档视图整个隐藏），
    // 留着这个按钮是在提供一个有去无回的动作，撤掉——archiveAsset 后端能力不动。
    expect(screen.queryByRole('button', { name: '归档' })).toBeNull()
  })

  it('点击抽屉图片打开 lightbox，点击蒙版关闭', async () => {
    const getAssetDownload = vi.fn().mockResolvedValue({ url: 'https://signed.test/image', expiresAt: '2026-09-01T09:00:00Z' })
    render(<MemoryRouter><AssetPreviewDrawer asset={base} onClose={() => {}} onToast={() => {}} assetClient={{ getAssetDownload }} /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('img', { name: '海报' }))
    const dialog = screen.getByRole('dialog', { name: '图片预览' })
    expect(within(dialog).getByRole('img', { name: '海报' }).className).toContain('max-w-[90vw]')
    fireEvent.click(dialog)
    expect(screen.queryByRole('dialog', { name: '图片预览' })).toBeNull()
  })

  it('shows a useful signed-url error', async () => {
    const getAssetDownload = vi.fn().mockRejectedValue(new Error('签名服务不可用'))
    render(<MemoryRouter><AssetPreviewDrawer asset={base} onClose={() => {}} onToast={() => {}} assetClient={{ getAssetDownload }} /></MemoryRouter>)
    expect((await screen.findByRole('alert')).textContent).toContain('签名服务不可用')
  })

  it.each([
    ['video', 'VIDEO', 'video/mp4'],
    ['pdf', 'DOCUMENT', 'application/pdf'],
  ] as const)('renders a signed %s preview', async (kind, assetKind, mimeType) => {
    const getAssetDownload = vi.fn().mockResolvedValue({ url: `https://signed.test/${kind}`, expiresAt: '2026-09-01T09:00:00Z' })
    render(<MemoryRouter><AssetPreviewDrawer asset={{ ...base, type: assetKind === 'DOCUMENT' ? 'document' : 'video', assetKind, mimeType }} onClose={() => {}} onToast={() => {}} assetClient={{ getAssetDownload }} /></MemoryRouter>)
    if (kind === 'video') expect((await screen.findByLabelText('海报') as HTMLVideoElement).getAttribute('src')).toBe('https://signed.test/video')
    else expect((await screen.findByTitle('海报') as HTMLIFrameElement).getAttribute('src')).toBe('https://signed.test/pdf')
  })

  it('回归：预览 src 用 disposition=inline 签名，下载按钮 href 用 disposition=attachment 签名（两者绝不共用同一个 URL）', async () => {
    // 服务端签名时 disposition=attachment 会让浏览器把 iframe/video/img 的资源导航当成下载，
    // 而不是内联渲染——这正是「点开 PDF 手册资产卡直接下载、没有内嵌预览」的根因。
    const getAssetDownload = vi.fn(async (_assetId: string, _signal?: AbortSignal, disposition?: string) => (
      disposition === 'inline'
        ? { url: 'https://signed.test/pdf-inline', expiresAt: '2026-09-01T09:00:00Z' }
        : { url: 'https://signed.test/pdf-attachment', expiresAt: '2026-09-01T09:00:00Z' }
    ))
    render(<MemoryRouter><AssetPreviewDrawer asset={{ ...base, type: 'document', assetKind: 'DOCUMENT', mimeType: 'application/pdf' }} onClose={() => {}} onToast={() => {}} assetClient={{ getAssetDownload }} /></MemoryRouter>)

    expect((await screen.findByTitle('海报') as HTMLIFrameElement).getAttribute('src')).toBe('https://signed.test/pdf-inline')
    expect(screen.getByRole('link', { name: '下载文件' }).getAttribute('href')).toBe('https://signed.test/pdf-attachment')
    expect(getAssetDownload).toHaveBeenCalledWith(base.id, expect.anything(), 'inline')
    expect(getAssetDownload).toHaveBeenCalledWith(base.id, expect.anything(), 'attachment')
  })

  it('never requests download for archived assets and disables unknown restore', async () => {
    const getAssetDownload = vi.fn()
    render(<MemoryRouter><AssetPreviewDrawer asset={{ ...base, assetStatus: 'ARCHIVED', archiveRestoreKnown: false }} onClose={() => {}} onToast={() => {}} onRestore={() => {}} assetClient={{ getAssetDownload }} /></MemoryRouter>)
    await waitFor(() => expect(getAssetDownload).not.toHaveBeenCalled())
    expect((screen.getByRole('button', { name: '无法恢复' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('link', { name: '下载文件' })).toBeNull()
  })
})
