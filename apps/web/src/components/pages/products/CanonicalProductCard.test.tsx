// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'

import { archiveProduct, getProductProfileImages, listProductFiles, type ProductFileView } from '@/lib/products/client'
import { CanonicalProductCard } from './CanonicalProductCard'
import { PRODUCT_PROFILE_IMAGES_STARTED_EVENT } from './profile-image-state'

vi.mock('@/lib/products/client', () => ({
  archiveProduct: vi.fn(),
  getProductProfileImages: vi.fn(),
  listProductFiles: vi.fn(),
  listProducts: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

/*
  真正的工作流浮层自己要拉产品和资料、还要恢复 localStorage 里的在途作业。
  这里要验的是「卡片上那颗按钮通不通到浮层」，不是浮层本身——它有自己的测试。
*/
vi.mock('@/components/pages/content/ContentAssetWorkflowDialog', () => ({
  ContentAssetWorkflowDialog: ({ open }: { open: boolean }) =>
    (open ? <div data-testid="content-asset-workflow-dialog" /> : null),
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '22222222-2222-4222-8222-222222222222'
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

function file(status: ProductFileView['status']): ProductFileView {
  return {
    id: FILE_ID,
    productId: PRODUCT_ID,
    originalName: 'manual.pdf',
    kind: 'DOCUMENT',
    status,
  } as unknown as ProductFileView
}

function renderCard(onDeleted?: () => void) {
  return render(
    <MemoryRouter>
      <CanonicalProductCard product={product} index={0} onDeleted={onDeleted} />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.mocked(listProductFiles).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(getProductProfileImages).mockRejectedValue(new Error('图片读取失败'))
  vi.mocked(archiveProduct).mockResolvedValue({ id: PRODUCT_ID, status: 'ARCHIVED' } as never)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CanonicalProductCard', () => {
  it('不再在卡片上画六维雷达图或任何维度分', async () => {
    /*
      真实产品上六维里好几维是 0 分——不是产品不好，是用户上传的资料里没有这类信息。
      给工厂客户看评不准的分，比不给更伤信任，所以整块从前台隐藏。
      评分算法和 /dimension-scores 接口都没动，这里守的是「前台不再表达它」。
    */
    const { container } = renderCard()

    expect(await screen.findByText('精密齿板')).toBeTruthy()
    expect(screen.queryByLabelText('六维评分雷达图')).toBeNull()
    expect(screen.queryByText('能力优势')).toBeNull()
    expect(screen.queryByText('可信度依据')).toBeNull()
    expect(screen.queryByText('暂无评分数据')).toBeNull()
    expect(container.textContent).not.toMatch(/\d+\s*%/)
  })

  it('卡片右上角是删除按钮（带二次确认），不再是「↗」外链箭头', async () => {
    // 点卡片本身就会跳转详情页，箭头是多余的重复提示；删除紧挨着大点击区，
    // 误触代价是一整个产品档案，所以必须走二次确认才能真正调用 archiveProduct。
    const onDeleted = vi.fn()
    const { container } = renderCard(onDeleted)

    expect(await screen.findByText('精密齿板')).toBeTruthy()
    expect(container.querySelector('.lucide-arrow-up-right')).toBeNull()

    const deleteButton = await screen.findByRole('button', { name: '删除 精密齿板' })
    fireEvent.click(deleteButton)

    // 点了删除按钮，弹出二次确认之前不能直接调用 archiveProduct。
    expect(archiveProduct).not.toHaveBeenCalled()

    const confirmButton = await screen.findByRole('button', { name: '确认删除' })
    fireEvent.click(confirmButton)

    await waitFor(() => expect(archiveProduct).toHaveBeenCalledWith(PRODUCT_ID))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce())
  })

  it('「生成内容资产」前置到卡片上；没有已解析资料时禁用并说明原因', async () => {
    renderCard()

    const generate = await screen.findByRole('button', { name: '生成内容资产' })
    expect((generate as HTMLButtonElement).disabled).toBe(true)
    expect(generate.getAttribute('title')).toBe('至少需要一份已解析资料')
    // 禁用态不能让点击穿透到整张卡的 Link 上，否则「点不动」会变成「莫名跳转」。
    expect(generate.className).toContain('disabled:pointer-events-auto')
  })

  it('有已解析资料时按钮可点，并在卡片上就地打开生成浮层', async () => {
    vi.mocked(listProductFiles).mockResolvedValue({ items: [file('PARSED')], nextCursor: null })
    renderCard()

    const generate = await screen.findByRole('button', { name: '生成内容资产' })
    await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false))
    expect(generate.getAttribute('title')).toBeNull()

    fireEvent.click(generate)

    expect(screen.getByTestId('content-asset-workflow-dialog')).toBeTruthy()
  })

  describe('生成中的视觉素材', () => {
    /**
     * 造一份「头像已好、封面还在生成」的返回。
     * startedAt 是环唯一的真实输入，pending 态必须带上它。
     */
    function pendingCover(startedAt?: string) {
      return {
        ok: true as const,
        productId: PRODUCT_ID,
        avatar: { status: 'pending' as const, message: '正在生成产品视觉素材。', ...(startedAt ? { startedAt } : {}) },
        cover: { status: 'pending' as const, message: '正在生成产品视觉素材。', ...(startedAt ? { startedAt } : {}) },
      }
    }

    function readyCover() {
      return {
        ok: true as const,
        productId: PRODUCT_ID,
        avatar: {
          status: 'ready' as const, mimeType: 'image/png', byteSize: 1024,
          contentPath: `/api/v1/product-profile-images/${PRODUCT_ID}/avatar/content`,
          updatedAt: NOW,
        },
        cover: {
          status: 'ready' as const, mimeType: 'image/png', byteSize: 2048,
          contentPath: `/api/v1/product-profile-images/${PRODUCT_ID}/cover/content`,
          updatedAt: NOW,
        },
      }
    }

    function noImagesYet() {
      return {
        ok: true as const,
        productId: PRODUCT_ID,
        avatar: { status: 'empty' as const, message: '产品视觉素材暂未生成。' },
        cover: { status: 'empty' as const, message: '产品视觉素材暂未生成。' },
      }
    }

    it('出图在卡片挂载之后才开始时，卡片也要跟上——不能只覆盖「已经在生成中」', async () => {
      /*
        真机上那条「还是没有环，刷新才有图」的根因，时间线一分不差：

          05:03:27  建产品，卡片挂载 → 读到 empty（出图还没开始）→ 轮询当场停
          05:03:52  解析完成，出图才建行
          05:04:11  图 READY
          05:05:09  卡片仍是空占位

        第一版修复只让「读到 pending」时接着轮询，而卡片读的那一刻服务端一行都还没有。
        empty 不能无脑接着轮询（没传过资料的产品永远是 empty），所以靠事件精确唤醒。
      */
      vi.useFakeTimers()
      try {
        vi.mocked(getProductProfileImages).mockResolvedValue(noImagesYet() as never)
        renderCard()

        await vi.waitFor(() => expect(vi.mocked(getProductProfileImages)).toHaveBeenCalled())
        // empty 不排下一拍：这是刻意的，否则空产品会挂一条打不完的请求。
        const callsWhileEmpty = vi.mocked(getProductProfileImages).mock.calls.length
        await vi.advanceTimersByTimeAsync(30_000)
        expect(vi.mocked(getProductProfileImages).mock.calls.length).toBe(callsWhileEmpty)
        expect(screen.queryByRole('progressbar')).toBeNull()

        // 解析跑完，出图被服务端受理——上传面板在这时广播。
        vi.mocked(getProductProfileImages).mockResolvedValue(pendingCover('2026-09-15T03:00:00.000Z') as never)
        window.dispatchEvent(new CustomEvent(PRODUCT_PROFILE_IMAGES_STARTED_EVENT, {
          detail: { productId: PRODUCT_ID },
        }))

        // 收到事件立刻重读，这次读到 pending，环出现、轮询重新跑起来。
        await vi.waitFor(() => expect(screen.getByRole('progressbar', { name: '正在生成精密齿板的封面图' })).toBeTruthy())

        vi.mocked(getProductProfileImages).mockResolvedValue(readyCover() as never)
        await vi.advanceTimersByTimeAsync(5_000)
        await vi.waitFor(() => expect(screen.getByAltText('精密齿板封面图')).toBeTruthy())
      } finally {
        vi.useRealTimers()
      }
    })

    it('别的产品的出图事件不会惊动这张卡片', async () => {
      vi.useFakeTimers()
      try {
        vi.mocked(getProductProfileImages).mockResolvedValue(noImagesYet() as never)
        renderCard()

        await vi.waitFor(() => expect(vi.mocked(getProductProfileImages)).toHaveBeenCalled())
        const before = vi.mocked(getProductProfileImages).mock.calls.length

        window.dispatchEvent(new CustomEvent(PRODUCT_PROFILE_IMAGES_STARTED_EVENT, {
          detail: { productId: '99999999-9999-4999-8999-999999999999' },
        }))
        await vi.advanceTimersByTimeAsync(1_000)

        // 一屏十几张卡都挂着监听，不按 productId 过滤就是一次广播打十几个请求。
        expect(vi.mocked(getProductProfileImages).mock.calls.length).toBe(before)
      } finally {
        vi.useRealTimers()
      }
    })

    it('生成完成后卡片自己就换成图，不用点进详情页再退回来', async () => {
      /*
        这是真机上那条反馈的判据：「生成头像、预览图片的时候，产品档案的卡片不会自动刷新」。
        根因不是动效，是卡片只在挂载时读一次状态——出图是后台任务，跑完不通知客户端，
        不再读一次就永远停在生成中。

        第一次读到 pending、第二次读到 ready：卡片必须自己完成这次切换。
      */
      vi.useFakeTimers()
      try {
        vi.mocked(getProductProfileImages)
          .mockResolvedValueOnce(pendingCover('2026-09-15T03:00:00.000Z') as never)
          .mockResolvedValue(readyCover() as never)

        renderCard()

        // 第一拍：还在生成，画的是环而不是图。
        await vi.waitFor(() => expect(screen.getByRole('progressbar', { name: '正在生成精密齿板的封面图' })).toBeTruthy())
        expect(screen.queryByAltText('精密齿板封面图')).toBeNull()

        // 推过一个轮询间隔，第二次读取拿到 ready。
        await vi.advanceTimersByTimeAsync(5_000)

        await vi.waitFor(() => expect(screen.getByAltText('精密齿板封面图')).toBeTruthy())
        expect(screen.queryByRole('progressbar')).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('两张都落定后停止轮询——稳态下一张卡片不该再发请求', async () => {
      vi.useFakeTimers()
      try {
        vi.mocked(getProductProfileImages).mockResolvedValue(readyCover() as never)
        renderCard()

        await vi.waitFor(() => expect(screen.getByAltText('精密齿板封面图')).toBeTruthy())
        const callsAfterSettled = vi.mocked(getProductProfileImages).mock.calls.length

        // 一屏十几张卡，落定后还继续轮询就是十几条常驻请求。
        await vi.advanceTimersByTimeAsync(60_000)
        expect(vi.mocked(getProductProfileImages).mock.calls.length).toBe(callsAfterSettled)
      } finally {
        vi.useRealTimers()
      }
    })

    it('环心的数字就是环的填充度，两者必须是同一个数', async () => {
      /*
        第一版环心放的是已等待秒数（`6s`），想法是"不是完成度就别写成百分比"。
        真机验收当场推翻：铭哥把 `6s` 读成 6%，反馈"快完成了还显示 18%，数值和 graph 不匹配"。
        环心那个位置的视觉约定就是百分比，放别的量只会被读成一个对不上的百分比——
        界面看着像坏了，比直接给百分比更糟。

        所以环心 = 环的填充度，严格同一个数。真实的秒数没丢，挪到下面那行文案里。
      */
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-15T03:00:18.000Z'))
      try {
        vi.mocked(getProductProfileImages).mockResolvedValue(pendingCover('2026-09-15T03:00:00.000Z') as never)
        renderCard()

        await vi.waitFor(() => expect(screen.getByRole('progressbar', { name: '正在生成精密齿板的封面图' })).toBeTruthy())

        const ring = screen.getByRole('progressbar', { name: '正在生成精密齿板的封面图' })
        const value = Number(ring.getAttribute('aria-valuenow'))
        // 18 秒 / τ=6s → 99 × 18/24 = 74.25，取整 74。
        expect(value).toBe(74)
        // 铁律：满环只能由 READY 给出。
        expect(value).toBeLessThan(100)

        // 环心写的必须就是这个数，不是别的量。
        expect(screen.getByText(`${value}%`)).toBeTruthy()
        /*
          整张卡片只能有**一个**环。

          头像和封面是同一次出图任务里的两张图，各自 await 各自的模型调用，完成时间差几秒。
          两个环同时转，一是同一件事说了两遍，二是必然出现「大圈已经换成图了、小圈还在转」——
          真机上就是这么被打回来的。进度只由封面那个大环表达。
        */
        expect(screen.getAllByRole('progressbar')).toHaveLength(1)
        // 秒数仍然可见，只是在下面那行——那个位置没有百分比的视觉约定。
        expect(screen.getByText('生成中 · 18 秒')).toBeTruthy()
        // 环心不能再出现会被读成百分比的裸秒数。
        expect(screen.queryByText('18s')).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('服务端没给 startedAt 时退回不定态，不拿本地时间伪造一个起点', async () => {
      vi.mocked(getProductProfileImages).mockResolvedValue(pendingCover() as never)
      renderCard()

      const ring = await screen.findByRole('progressbar', { name: '正在生成精密齿板的封面图' })
      // 不定态没有 aria-valuenow：我们对「跑了多久」一无所知，就不假装知道。
      expect(ring.getAttribute('aria-valuenow')).toBeNull()
    })
  })
})
