// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import type { AssetView, AssetFolderView } from '@aivoya/contracts/assets'
import { toast } from 'sonner'

import Content from './Content'
import { invalidateResourceCache } from '@/lib/cache/resource-cache'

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

/*
  卡片上那条 hover 才升起的遮罩（「预览」+「归档」）已经整条撤下：预览和点卡片本体是同一个结果，
  归档视图也早已从页面收敛。单资产归档能力（含撤销）没有下线——Content 仍把它挂在 AssetCard 的
  onArchive 上，只是当前没有卡片级的可见入口（页面上可见的归档入口是多选后的批量操作条）。

  为了继续覆盖「归档 → 撤销 → 撤销失败上报」这条链路，这里给 AssetCard 包一层只记录 props 的壳：
  渲染的仍然是真实卡片（其余用例照常按真实 DOM 断言），只是把 onArchive 捞出来供测试直接调用。
*/
const { archiveHandlers } = vi.hoisted(() => ({ archiveHandlers: new Map<string, () => void>() }))
vi.mock('@/components/pages/content/AssetCard', async (importOriginal) => {
  const React = await import('react')
  const actual = await importOriginal<typeof import('@/components/pages/content/AssetCard')>()
  return {
    AssetCard: (props: Parameters<typeof actual.AssetCard>[0]) => {
      archiveHandlers.set(props.asset.id, () => props.onArchive(props.asset))
      return React.createElement(actual.AssetCard, props)
    },
  }
})

/** 触发某份资产的单资产归档能力（卡片上已无可见入口，见上方说明）。 */
function archiveById(id: string) {
  const trigger = archiveHandlers.get(id)
  if (!trigger) throw new Error(`no archive handler captured for ${id}`)
  act(() => { trigger() })
}

const now = '2026-09-01T08:00:00.000Z'
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const assetIds = {
  poster: '11111111-1111-4111-8111-111111111111',
  manual: '22222222-2222-4222-8222-222222222222',
  video: '33333333-3333-4333-8333-333333333333',
  human: '44444444-4444-4444-8444-444444444444',
}
const folderId = '55555555-5555-4555-8555-555555555555'

function canonicalAsset(
  id: string,
  kind: AssetView['kind'],
  title: string,
  timestamps: Readonly<{ createdAt?: string, updatedAt?: string }> = {},
): AssetView {
  const createdAt = timestamps.createdAt ?? now
  const updatedAt = timestamps.updatedAt ?? createdAt
  return {
    id, folderId: null, productId: null, kind, status: 'APPROVED', version: 1,
    archivedAt: null, archivedById: null, archivedFromStatus: null,
    currentVersion: {
      id: id.replace(/^./u, '9'), versionNumber: 1, title, body: kind === 'COPY' ? '正文' : null,
      language: 'zh', channel: 'GENERAL', market: '中国', targetRole: null,
      mimeType: kind === 'DOCUMENT' ? 'application/pdf' : kind === 'VIDEO' || kind === 'DIGITAL_HUMAN' ? 'video/mp4' : 'image/png',
      size: kind === 'COPY' ? null : '100', sha256: kind === 'COPY' ? null : 'a'.repeat(64),
      durationMs: kind === 'VIDEO' || kind === 'DIGITAL_HUMAN' ? 1000 : null,
      width: null, height: null, generationRecordId: null, generationTruth: null, createdAt,
    },
    createdAt, updatedAt,
  }
}

function folder(version = 1, name = '德国活动'): AssetFolderView {
  return { id: folderId, parentId: null, name, status: 'ACTIVE', version, createdAt: now, updatedAt: now }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

function createCanonicalFetch(seed?: readonly AssetView[]) {
  let assets: AssetView[] = seed ? [...seed] : [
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
  archiveHandlers.clear()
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
    // 上一次成功加载已经把列表写进了跨路由缓存（lib/cache/resource-cache.ts）。不清掉的话
    // 下面这次渲染会直接命中新鲜缓存、根本不再请求，也就测不到"游标重复时 fail closed"。
    // 清缓存正是在模拟"缓存已过期、必须真的重新拉一次"的那个时刻。
    invalidateResourceCache()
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

  /**
   * 首屏关键路径：列表回来就能渲染，不再为每张海报单独请求一次原图下载地址。
   * 原先是 listAssets → 每张海报 getAssetDownload（Promise.all 等齐）→ 才显示，
   * 列表之后多一整轮往返，任何一张慢了整页都不显示；卡片还用的是 1–2 MB 的原图。
   */
  it('加载列表时不再逐张请求海报下载地址，卡片直接用缩略图', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    // 海报与手册不再请求下载地址。（视频/数字人卡片为显示视频帧仍会按需签一个 inline 地址，
    // 那是卡片级的另一条链路，不在这次改动范围内。）
    for (const id of [assetIds.poster, assetIds.manual]) {
      expect(api.calls.some(({ path }) => path.startsWith(`/api/v1/assets/${id}/download`))).toBe(false)
    }
    const poster = screen.getAllByRole('img').find((img) => img.getAttribute('src')?.includes(`/assets/${assetIds.poster}/thumbnail`))
    expect(poster).toBeTruthy()
  })

  it('同一天生成的资产按生成时间从新到旧排，而不是退化成任意顺序', async () => {
    // 列表排序一度用 `updated`，而 mapper 把它截成了纯日期（`.slice(0, 10)`）——同一天生成的
    // 资产排序键完全相同，localeCompare 恒返回 0，排序退化成任意顺序。用户看到的就是"既不按
    // 生成先后、也不按名称或文件夹"的乱序，而且同一天生成的资产越多越明显。
    // 这里四份资产刻意同日、只差时分秒，并按乱序喂进来。
    const api = createCanonicalFetch([
      canonicalAsset(assetIds.video, 'VIDEO', '第三个', { createdAt: '2026-09-21T09:15:25.318Z' }),
      canonicalAsset(assetIds.poster, 'POSTER', '最早的', { createdAt: '2026-09-21T08:13:50.807Z' }),
      // 最早生成、但刚刚被改过——不能因为 updatedAt 新就排到前面去。
      canonicalAsset(assetIds.human, 'DIGITAL_HUMAN', '改过的', {
        createdAt: '2026-09-21T07:09:34.280Z', updatedAt: '2026-09-21T09:59:59.999Z',
      }),
      canonicalAsset(assetIds.manual, 'DOCUMENT', '最新的', { createdAt: '2026-09-21T09:27:19.323Z' }),
    ])
    await renderContent(api.fetchImpl, '最新的')

    const expected = ['最新的', '第三个', '最早的', '改过的']
    const rendered = expected
      .map((title) => ({ title, node: screen.getByText(title) }))
      .sort((a, b) => (
        a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
      ))
      .map(({ title }) => title)
    expect(rendered).toEqual(expected)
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

  it('is a pure result library: no generation/archive-view/folder entry points, exactly three filters', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    // 生成/归档视图/自建文件夹/移动 入口已全部收敛出页面
    expect(screen.queryByRole('button', { name: '已归档' })).toBeNull()
    expect(screen.queryByRole('button', { name: '返回资产库' })).toBeNull()
    expect(screen.queryByRole('button', { name: '新建文件夹' })).toBeNull()
    expect(screen.queryByRole('button', { name: '去产品页生成内容' })).toBeNull()
    expect(screen.queryByRole('button', { name: '移动' })).toBeNull()
    expect(screen.queryByText('渠道')).toBeNull()
    expect(screen.queryByText('目标市场')).toBeNull()

    // 只剩搜索、语言、产品三个筛选控件
    expect(screen.getByPlaceholderText('搜索资产标题…')).toBeTruthy()
    expect(screen.getByText('全部语言')).toBeTruthy()
    expect(screen.getByText('全部产品')).toBeTruthy()
  })

  it('archives an asset from the grid and restores it via the undo toast on success', async () => {
    // 归档视图已从页面收敛，恢复现在只能走归档 toast 的撤销动作——不再有单独的「已归档」页面可跳转。
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)
    // 第四轮：预览抽屉的「归档」按钮（第三轮撤）和卡片 hover 遮罩上的「归档」（本轮撤）都没有了，
    // 单资产归档能力改为直接调用 Content 挂在 AssetCard onArchive 上的那个入口，见文件头说明。
    archiveById(assetIds.poster)
    await waitFor(() => expect(screen.queryByText('海报资产')).toBeNull())

    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1] as { action?: { onClick?: () => void } }
    options.action?.onClick?.()
    await waitFor(() => expect(screen.getByText('海报资产')).toBeTruthy())

    expect(api.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE', body: { version: 1 } }),
      expect.objectContaining({ path: `/api/v1/assets/${assetIds.poster}/restore`, method: 'POST', body: { version: 2 } }),
    ]))
  })

  it('shows the per-card delete button at rest inside the card body, with no hover overlay left', async () => {
    // 第二轮修复：卡片右上角原来是一个悬停才出现的绿色 Link2 图标，且删除按钮也要靠悬停才显示，
    // 两者会在 hover 时重叠。现在 Link2 图标整个删掉，删除按钮常驻不再依赖 opacity-0/group-hover。
    // 第四轮：删除按钮从封面图的覆盖层搬进卡体、与标题同行（对齐产品资料库的卡片），
    // 同时 hover 遮罩（预览 / 归档）整条撤下。
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    const deleteButton = screen.getByRole('button', { name: '删除「海报资产」' })
    expect(deleteButton.className).not.toMatch(/opacity-0/)
    expect(deleteButton.className).not.toMatch(/group-hover/)
    expect(document.querySelector('svg.lucide-link-2')).toBeNull()

    // 删除按钮与标题同一行，不再浮在封面图上。
    const heading = screen.getByRole('heading', { name: '海报资产' })
    expect(heading.parentElement?.contains(deleteButton)).toBe(true)
    expect(deleteButton.className).toContain('h-[22px]')

    // 卡片上不再有 hover 才升起的遮罩，也没有遮罩里的「预览 / 归档」入口。
    const poster = heading.closest('article')!
    expect(within(poster).queryByTitle('归档')).toBeNull()
    expect(within(poster).queryByTitle('预览')).toBeNull()
    expect(poster.querySelector('.group-hover\\:translate-y-0')).toBeNull()
  })

  it('confirms and deletes an asset from the visible list through the project AlertDialog (not window.confirm)', async () => {
    // 第三轮修复：原生 window.confirm 换成项目自己的 AlertDialog，和产品资料库的删除确认
    // 保持同一套组件与视觉风格。这里断言弹窗走的是 role="alertdialog"，不是浏览器原生弹窗。
    const api = createCanonicalFetch()
    const confirmSpy = vi.spyOn(window, 'confirm')
    await renderContent(api.fetchImpl)

    fireEvent.click(screen.getByRole('button', { name: '删除「海报资产」' }))
    expect(confirmSpy).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('确定删除「海报资产」吗？此操作不可撤销。')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))

    await waitFor(() => expect(screen.queryByText('海报资产')).toBeNull())
    expect(api.calls).toContainEqual(expect.objectContaining({
      path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE', body: { version: 1 },
    }))
    // 删除是软删除（服务端 DELETE /assets/:id 走的就是 archive），所以提示必须带撤销入口。
    expect(toast.success).toHaveBeenCalledWith('已删除「海报资产」', expect.objectContaining({
      action: expect.objectContaining({ label: '撤销' }),
    }))
    confirmSpy.mockRestore()
  })

  it('「删除中」这个反馈态一旦出现就停留得足够久，不会一闪而过', async () => {
    /*
      验收手册上的原话是「几乎没有察觉，太快了」：删除请求常常 100–300ms 就回来了，
      转圈和文案在同一帧里出现又消失，只留下「我是不是没点到」的疑惑。
      现在给它一个最小显示时长——请求再快，这个态也要看得清。
      这里钉的是「快请求下它仍然可见」，不是具体多少毫秒：mock 的 fetch 立刻就 resolve，
      没有最小显示时长的话下面这一断言必然落空。
    */
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    fireEvent.click(screen.getByRole('button', { name: '删除「海报资产」' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))

    // 让请求本身跑完（mock 是同步 resolve 的），此刻仍然应该看得到「删除中…」。
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('删除中…')).toBeTruthy()

    await waitFor(() => expect(screen.queryByText('海报资产')).toBeNull())
    expect(toast.success).toHaveBeenCalledWith('已删除「海报资产」', expect.objectContaining({
      action: expect.objectContaining({ label: '撤销' }),
    }))
  })

  it('keeps an asset when deletion confirmation is cancelled', async () => {
    const api = createCanonicalFetch()
    await renderContent(api.fetchImpl)

    fireEvent.click(screen.getByRole('button', { name: '删除「海报资产」' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByText('海报资产')).toBeTruthy()
    expect(api.calls).not.toContainEqual(expect.objectContaining({
      path: `/api/v1/assets/${assetIds.poster}`, method: 'DELETE',
    }))
  })

  it('reports a failed toast undo restore instead of faking success', async () => {
    const api = createCanonicalFetch(); await renderContent(api.fetchImpl)
    archiveById(assetIds.poster)
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalled())
    api.failNextRestore()
    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1] as { action?: { onClick?: () => void } }
    options.action?.onClick?.()
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith('恢复失败', expect.any(Object)))
  })
})
