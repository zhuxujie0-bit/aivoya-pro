// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import type { AssetView, AssetFolderView } from '@aivoya/contracts/assets'
import { toast } from 'sonner'

import Content from './Content'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'layout', 'layoutId']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { AnimatePresence: ({ children }: { children: React.ReactNode }) => children, motion: Motion }
})
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}))

const now = '2026-09-01T08:00:00.000Z'
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const assetIds = {
  poster: '11111111-1111-4111-8111-111111111111',
  manual: '22222222-2222-4222-8222-222222222222',
  video: '33333333-3333-4333-8333-333333333333',
  human: '44444444-4444-4444-8444-444444444444',
}
const folderId = '55555555-5555-4555-8555-555555555555'

function canonicalAsset(id: string, kind: AssetView['kind'], title: string): AssetView {
  return {
    id, folderId: null, productId: null, kind, status: 'APPROVED', version: 1,
    archivedAt: null, archivedById: null, archivedFromStatus: null,
    currentVersion: {
      id: id.replace(/^./u, '9'), versionNumber: 1, title, body: kind === 'COPY' ? '正文' : null,
      language: 'zh', channel: 'GENERAL', market: '中国', targetRole: null,
      mimeType: kind === 'DOCUMENT' ? 'application/pdf' : kind === 'VIDEO' || kind === 'DIGITAL_HUMAN' ? 'video/mp4' : 'image/png',
      size: kind === 'COPY' ? null : '100', sha256: kind === 'COPY' ? null : 'a'.repeat(64),
      durationMs: kind === 'VIDEO' || kind === 'DIGITAL_HUMAN' ? 1000 : null,
      width: null, height: null, generationRecordId: null, generationTruth: null, createdAt: now,
    },
    createdAt: now, updatedAt: now,
  }
}

function folder(version = 1, name = '德国活动'): AssetFolderView {
  return { id: folderId, parentId: null, name, status: 'ACTIVE', version, createdAt: now, updatedAt: now }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

function createCanonicalFetch() {
  let assets: AssetView[] = [
    canonicalAsset(assetIds.poster, 'POSTER', '海报资产'),
    canonicalAsset(assetIds.manual, 'DOCUMENT', '手册资产'),
    canonicalAsset(assetIds.video, 'VIDEO', '工厂视频'),
    canonicalAsset(assetIds.human, 'DIGITAL_HUMAN', '数字人视频'),
  ]
  let folders: AssetFolderView[] = []
  let failedMoves = new Set<string>()
  let failRestore = false
  const calls: Array<{ path: string; method: string; body?: Record<string, unknown> }> = []

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init.method ?? 'GET').toUpperCase()
    const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined
    calls.push({ path: url.pathname + url.search, method, body })

    if (url.pathname === '/api/v1/asset-folders' && method === 'GET') {
      return json({ items: folders.filter(({ status }) => status === 'ACTIVE'), nextCursor: null })
    }
    if (url.pathname === '/api/v1/asset-folders' && method === 'POST') {
      const created = folder(1, String(body?.name))
      folders = [created, ...folders]
      return json(created, 201)
    }
    if (url.pathname === `/api/v1/asset-folders/${folderId}` && method === 'PATCH') {
      const updated = folder(Number(body?.version) + 1, String(body?.name))
      folders = [updated]
      return json(updated)
    }
    if (url.pathname === `/api/v1/asset-folders/${folderId}` && method === 'DELETE') {
      folders = []
      return json({ ...folder(3), status: 'ARCHIVED' })
    }
    const restoreMatch = /^\/api\/v1\/assets\/([^/]+)\/restore$/u.exec(url.pathname)
    if (restoreMatch && method === 'POST') {
      if (failRestore) return json({ code: 'RESTORE_FAILED' }, 503)
      const current = assets.find(({ id }) => id === restoreMatch[1])!
      const restored: AssetView = {
        ...current, status: current.archivedFromStatus ?? 'APPROVED', version: current.version + 1,
        archivedAt: null, archivedById: null, archivedFromStatus: null,
      }
      assets = assets.map((asset) => asset.id === restored.id ? restored : asset)
      return json(restored)
    }
    const assetMatch = /^\/api\/v1\/assets\/([^/]+)$/u.exec(url.pathname)
    if (assetMatch && method === 'GET') {
      const current = assets.find((asset) => asset.id === assetMatch[1])
      return current ? json(current) : json({ code: 'ASSET_NOT_FOUND' }, 404)
    }
    if (assetMatch && method === 'DELETE') {
      const current = assets.find(({ id }) => id === assetMatch[1])!
      const archived: AssetView = {
        ...current, status: 'ARCHIVED', version: current.version + 1,
        archivedAt: now, archivedById: actorId, archivedFromStatus: current.status,
      }
      assets = assets.map((asset) => asset.id === archived.id ? archived : asset)
      return json(archived)
    }
    if (assetMatch && method === 'PATCH') {
      if (failedMoves.has(assetMatch[1]!)) return json({ code: 'ASSET_VERSION_CONFLICT' }, 409)
      const current = assets.find(({ id }) => id === assetMatch[1])!
      const moved = { ...current, folderId: String(body?.folderId), version: current.version + 1 }
      assets = assets.map((asset) => asset.id === moved.id ? moved : asset)
      return json(moved)
    }
    if (url.pathname === '/api/v1/assets' && method === 'GET') {
      const status = url.searchParams.get('status')
      return json({
        items: status === 'ARCHIVED'
          ? assets.filter((asset) => asset.status === 'ARCHIVED')
          : assets.filter((asset) => asset.status !== 'ARCHIVED'),
        nextCursor: null,
      })
    }
    if (url.pathname === '/api/v1/products' && method === 'GET') return json({ items: [], nextCursor: null })
    return json({ code: 'NOT_FOUND' }, 404)
  })

  return {
    fetchImpl, calls,
    setFolders: (next: AssetFolderView[]) => { folders = next },
    failMoves: (...ids: string[]) => { failedMoves = new Set(ids) },
    failNextRestore: () => { failRestore = true },
  }
}

function Location() {
  return <div data-testid="location">{useLocation().pathname}</div>
}

async function renderContent(fetchImpl: typeof fetch, expectedTitle: string | null = '海报资产', initialEntry = '/content') {
  vi.stubGlobal('fetch', fetchImpl)
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="*" element={<><Location /><Content /></>} />
      </Routes>
    </MemoryRouter>,
  )
  if (expectedTitle) await waitFor(() => expect(screen.getByText(expectedTitle)).toBeTruthy())
}

afterEach(() => {
  cleanup()
  localStorage.removeItem('aivoya_locale')
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

beforeEach(() => {
  vi.stubEnv('VITE_API_BASE_URL', '')
})

describe('Content canonical asset library', () => {
  it('follows more than 20 asset pages and fails closed on a repeated cursor', async () => {
    let page = 0
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/assets') {
        page += 1
        const id = `77777777-7777-4777-8777-${String(page).padStart(12, '0')}`
        return json({ items: [canonicalAsset(id, 'POSTER', `分页资产-${page}`)], nextCursor: page < 22 ? `page-${page}` : null })
      }
      if (url.pathname === '/api/v1/asset-folders' || url.pathname === '/api/v1/products') return json({ items: [], nextCursor: null })
      return json({ code: 'NOT_FOUND' }, 404)
    })
    await renderContent(fetchImpl, '分页资产-1')
    await waitFor(() => expect(screen.getByText('共 22 份资产')).toBeTruthy())
    expect(fetchImpl.mock.calls.filter(([input]) => String(input).includes('/assets?')).length).toBe(22)

    page = 0
    cleanup()
    const repeated = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/assets') return json({ items: [], nextCursor: 'same' })
      return json({ items: [], nextCursor: null })
    })
    await renderContent(repeated, null)
    expect(await screen.findByText('资产加载失败')).toBeTruthy()
  })

  it('shows the frozen tabs and merges VIDEO + DIGITAL_HUMAN while 手册 maps DOCUMENT', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    expect(screen.getAllByRole('button').filter((button) => ['全部', '海报', '手册', '视频'].some((label) => button.textContent?.startsWith(label))).map((button) => button.textContent?.replace(/\d+$/u, '')))
      .toEqual(expect.arrayContaining(['全部', '海报', '手册', '视频']))

    fireEvent.click(screen.getByRole('button', { name: /^手册\d+$/u }))
    expect(screen.getByText('手册资产')).toBeTruthy()
    expect(screen.queryByText('海报资产')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^视频\d+$/u }))
    expect(screen.getByText('工厂视频')).toBeTruthy()
    expect(screen.getByText('数字人视频')).toBeTruthy()
  })

  it('opens a listed asset from an assetId deep link and reports an unknown asset honestly', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl, null, `/content?assetId=${assetIds.manual}`)
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /手册资产/ })).toBeTruthy()

    cleanup()
    await renderContent(api.fetchImpl, null, '/content?assetId=99999999-9999-4999-8999-999999999999')
    expect((await screen.findByRole('alert')).textContent).toContain('找不到该资产')
  })

  it('exposes the three real actions and routes generation to products', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    expect(screen.getByRole('button', { name: '已归档' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '新建文件夹' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '去产品页生成内容' }))
    expect(screen.getByTestId('location').textContent).toBe('/products')
  })

  it('loads archived assets by status and restores with the current optimistic version', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)
    const poster = screen.getByText('海报资产').closest('article')!
    fireEvent.click(poster)
    fireEvent.click(await screen.findByRole('button', { name: '归档' }))
    await waitFor(() => expect(screen.queryByText('海报资产')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: '已归档' }))
    expect(await screen.findByText('海报资产')).toBeTruthy()
    fireEvent.click(screen.getByText('海报资产').closest('article')!)
    fireEvent.click(await screen.findByRole('button', { name: '恢复' }))
    await waitFor(() => expect(screen.queryByText('海报资产')).toBeNull())

    expect(api.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE', body: { version: 1 } }),
      expect.objectContaining({ path: expect.stringContaining('status=ARCHIVED'), method: 'GET' }),
      expect.objectContaining({ path: `/api/v1/assets/${assetIds.poster}/restore`, method: 'POST', body: { version: 2 } }),
    ]))
  })

  it('confirms and deletes an asset from the visible list through the canonical API', async () => {
    const api = createCanonicalFetch()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await renderContent(api.fetchImpl)

    fireEvent.click(screen.getByRole('button', { name: '删除「海报资产」' }))

    await waitFor(() => expect(screen.queryByText('海报资产')).toBeNull())
    expect(confirm).toHaveBeenCalledWith('确定删除「海报资产」吗？删除后资产将移入已归档。')
    expect(api.calls).toContainEqual(expect.objectContaining({
      path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE', body: { version: 1 },
    }))
    expect(toast.success).toHaveBeenCalledWith('已删除「海报资产」')
    confirm.mockRestore()
  })

  it('keeps an asset when deletion confirmation is cancelled', async () => {
    const api = createCanonicalFetch()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await renderContent(api.fetchImpl)

    fireEvent.click(screen.getByRole('button', { name: '删除「海报资产」' }))

    expect(screen.getByText('海报资产')).toBeTruthy()
    expect(api.calls).not.toContainEqual(expect.objectContaining({
      path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE',
    }))
    confirm.mockRestore()
  })

  it('creates and renames a canonical folder with returned optimistic versions', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: '新建文件夹' }))
    await user.type(screen.getByPlaceholderText('如:Q1 德国活动素材'), '德国活动')
    await user.click(screen.getByRole('button', { name: '创建' }))
    expect(await screen.findByText(/德国活动 · 0/u)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '重命名「德国活动」' }))
    const input = screen.getByDisplayValue('德国活动')
    await user.clear(input)
    await user.type(input, '欧洲活动')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText(/欧洲活动 · 0/u)).toBeTruthy()

    expect(api.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/api/v1/asset-folders', method: 'POST', body: { name: '德国活动', parentId: null } }),
      expect.objectContaining({ path: `/api/v1/asset-folders/${folderId}`, method: 'PATCH', body: { version: 1, name: '欧洲活动' } }),
    ]))
  })

  it('moves selected assets through PATCH /assets/:id with each current version', async () => {
    const api = createCanonicalFetch()
    api.setFolders([folder()])
    await renderContent(api.fetchImpl)
    const user = userEvent.setup()

    await user.click(screen.getByLabelText('选择 海报资产'))
    await user.click(screen.getByRole('button', { name: '移动' }))
    await user.click(await screen.findByRole('menuitem', { name: '德国活动' }))

    await waitFor(() => expect(api.calls).toContainEqual(expect.objectContaining({
      path: `/api/v1/assets/${assetIds.poster}`, method: 'PATCH', body: { version: 1, folderId },
    })))
    const movedCard = (await screen.findByText('海报资产')).closest('article')!
    fireEvent.click(movedCard)
    fireEvent.click(await screen.findByRole('button', { name: '归档' }))
    await waitFor(() => expect(api.calls).toContainEqual(expect.objectContaining({
      path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE', body: { version: 2 },
    })))
  })

  it('keeps the previous folder view when every batch move fails, but switches on partial success', async () => {
    const api = createCanonicalFetch(); api.setFolders([folder()]); api.failMoves(assetIds.poster, assetIds.manual)
    await renderContent(api.fetchImpl)
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('选择 海报资产'))
    await user.click(screen.getByLabelText('选择 手册资产'))
    await user.click(screen.getByRole('button', { name: '移动' }))
    await user.click(await screen.findByRole('menuitem', { name: '德国活动' }))
    await waitFor(() => expect(screen.getByText('海报资产')).toBeTruthy())
    expect(screen.getByText('手册资产')).toBeTruthy()

    api.failMoves(assetIds.manual)
    await user.click(screen.getByLabelText('选择 海报资产'))
    await user.click(screen.getByLabelText('选择 手册资产'))
    await user.click(screen.getByRole('button', { name: '移动' }))
    await user.click(await screen.findByRole('menuitem', { name: '德国活动' }))
    await waitFor(() => expect(screen.getByText('海报资产')).toBeTruthy())
    expect(screen.queryByText('手册资产')).toBeNull()
  })

  it('reports a failed toast undo restore instead of faking success', async () => {
    const api = createCanonicalFetch(); await renderContent(api.fetchImpl)
    fireEvent.click(screen.getByText('海报资产').closest('article')!)
    fireEvent.click(await screen.findByRole('button', { name: '归档' }))
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled())
    api.failNextRestore()
    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1] as { action?: { onClick?: () => void } }
    options.action?.onClick?.()
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith('恢复失败', expect.any(Object)))
  })

  it('archives an empty canonical folder and removes it only after server success', async () => {
    const api = createCanonicalFetch()
    api.setFolders([folder(2)])
    await renderContent(api.fetchImpl)

    fireEvent.click(screen.getByRole('button', { name: '归档「德国活动」' }))
    await waitFor(() => expect(screen.queryByText(/德国活动 · 0/u)).toBeNull())
    expect(api.calls).toContainEqual(expect.objectContaining({
      path: `/api/v1/asset-folders/${folderId}`, method: 'DELETE', body: { version: 2 },
    }))
  })
})

function LocaleControl() {
  const { setLocale } = useLanguage()
  return <button data-testid="locale-en" onClick={() => setLocale('en')}>English</button>
}

it('uses the completion locale when a folder is created and leaves its name untouched', async () => {
  const api = createCanonicalFetch()
  const pending = Promise.withResolvers<void>()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/api/v1/asset-folders') && init?.method === 'POST') await pending.promise
    return api.fetchImpl(input, init)
  }))
  render(<MemoryRouter><LanguageProvider><LocaleControl /><Content /></LanguageProvider></MemoryRouter>)
  await screen.findByText('海报资产')
  fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }))
  fireEvent.change(screen.getByPlaceholderText('如:Q1 德国活动素材'), { target: { value: '客户中文文件夹' } })
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  fireEvent.click(screen.getByTestId('locale-en'))
  await act(async () => pending.resolve())
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Created folder “客户中文文件夹”'))
  expect(api.calls.filter(({ method, path }) => method === 'POST' && path === '/api/v1/asset-folders')).toEqual([
    { path: '/api/v1/asset-folders', method: 'POST', body: { name: '客户中文文件夹', parentId: null } },
  ])
})
