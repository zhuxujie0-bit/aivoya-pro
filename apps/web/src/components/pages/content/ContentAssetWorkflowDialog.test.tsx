// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'

import {
  type ContentAssetGenerationType,
  ContentAssetClientError,
  createBrowserContentAssetWorkflowPort,
} from '@/lib/content-assets/client'
import type {
  ContentAssetGenerationSubmission,
  ContentAssetJob,
  ContentAssetWorkflowPort,
} from '@/lib/content-assets/client'
import { listProductFiles, listProducts, type ProductFileView, type ProductView } from '@/lib/products/client'
import { ContentAssetWorkflowDialog } from './ContentAssetWorkflowDialog'
import { invalidateResourceCache, writeResourceCache } from '@/lib/cache/resource-cache'
import { PRODUCTS_LIST_CACHE_KEY } from '@/lib/products/cache-keys'

vi.mock('@/lib/products/client', () => ({
  listProducts: vi.fn(),
  listProductFiles: vi.fn(),
}))

const jobId = '22222222-2222-4222-8222-222222222222'
const now = '2026-08-24T10:00:00.000Z'
const productId = '11111111-1111-4111-8111-111111111111'
const otherProductId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const activeJobKey = `aivoya.content-asset.active-job:${productId}`
const activeOperationKey = `aivoya.content-asset.active-operation:${productId}`

beforeEach(() => {
  // Default: no products, so the restore/poll/failure specs (which never touch the product
  // form) don't trigger a real network call through the unmocked module.
  vi.mocked(listProducts).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(listProductFiles).mockResolvedValue({ items: [], nextCursor: null })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.resetAllMocks()
  // 弹窗拿到产品列表后会回写跨路由缓存（模块级），不清就会串到下一个用例。
  invalidateResourceCache()
})

/**
 * 产品列表的首帧可用性。
 *
 * 2026-09-23 真机反馈：在一个产品还在生成时打开另一个产品的「生成内容资产」，下拉里只有
 * 「选择产品…」、下面写着「暂无产品，请先在产品资料库创建产品」——被理解成两个产品不能并行。
 * 实际是弹窗从空数组起步，列表请求（线上基线 1.5–3 秒）没回来之前，把「还在加载」说成了「没有数据」。
 */
describe('生成内容资产弹窗的产品列表', () => {
  const never = () => new Promise<never>(() => {})
  const port = () => createBrowserContentAssetWorkflowPort({ apiBaseUrl: 'https://api.test/api/v1', fetchImpl: vi.fn(never) })

  it('从产品卡片打开时，列表还没回来也已选中该产品，且不说「暂无产品」', async () => {
    vi.mocked(listProducts).mockImplementation(never)
    vi.mocked(listProductFiles).mockImplementation(never)

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port()} initialProduct={product()} />)

    const select = await screen.findByLabelText('产品') as HTMLSelectElement
    expect(select.value).toBe(productId)
    expect(screen.getByRole('option', { name: '智能传感器' })).toBeTruthy()
    expect(screen.queryByText('暂无产品，请先在产品资料库创建产品并上传资料')).toBeNull()
  })

  it('产品资料库页已缓存过列表时，首帧就能从全部产品里选', async () => {
    vi.mocked(listProducts).mockImplementation(never)
    writeResourceCache(PRODUCTS_LIST_CACHE_KEY, [product(), { ...product(), id: otherProductId, name: '另一个产品' }])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port()} />)

    expect(await screen.findByRole('option', { name: '另一个产品' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '智能传感器' })).toBeTruthy()
  })

  it('没有任何已知数据、列表还在加载时显示「加载中」，而不是「暂无产品」', async () => {
    vi.mocked(listProducts).mockImplementation(never)

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port()} />)

    expect(await screen.findByText('加载中…')).toBeTruthy()
    expect(screen.queryByText('暂无产品，请先在产品资料库创建产品并上传资料')).toBeNull()
  })

  it('列表确实返回为空时，才说「暂无产品」', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [], nextCursor: null })

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port()} />)

    expect(await screen.findByText('暂无产品，请先在产品资料库创建产品并上传资料')).toBeTruthy()
  })
})

describe('ContentAssetWorkflowDialog', () => {
  it('does not offer to abandon an intent after the API definitively rejects the submission', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
    vi.mocked(listProductFiles).mockResolvedValue({
      items: [productFile('text-file', 'manual.docx', 'PARSED')], nextCursor: null,
    })
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      code: 'CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED',
      message: 'no grounded knowledge',
    }), { status: 400, headers: { 'Content-Type': 'application/json' } }))
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl: 'https://api.test/api/v1', fetchImpl })
    const user = userEvent.setup()

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} />)
    await user.selectOptions(await screen.findByLabelText('产品'), productId)
    await screen.findByText('将自动使用该产品已解析的 1 份资料')
    await user.click(screen.getByRole('button', { name: '开始生成' }))

    expect(await screen.findByText('该产品还没有可用的产品知识，请先完成资料解析')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '放弃旧尝试' })).toBeNull()
    expect(localStorage.getItem(`aivoya.content-asset.pending-submission:${productId}`)).toBeNull()
  })

  it('automatically counts all parsed product files without a selector, then previews and downloads generated outputs', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
    vi.mocked(listProductFiles).mockResolvedValue({
      items: [
        productFile('front-file', 'front.pdf', 'PARSED'),
        productFile('side-file', 'side.pdf', 'PARSED'),
        productFile('third-file', 'third.pdf', 'PARSED'),
        productFile('unparsed-file', 'unparsed.pdf', 'PROCESSING'),
      ],
      nextCursor: null,
    })
    const port = new WorkflowFake([
      job('RUNNING', { progress: 52, statusMessage: '正在生成产品图' }),
      completedJob(),
    ])
    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={5} />)
    const user = userEvent.setup()

    const productSelect = await screen.findByLabelText('产品')
    await screen.findByRole('option', { name: '智能传感器' })
    await user.selectOptions(productSelect, productId)
    expect(await screen.findByText('将自动使用该产品已解析的 3 份资料')).toBeTruthy()
    // 说明保留，但不把内部枚举名念给客户听。
    expect(screen.getByText('纯文字资料模式：将根据已解析知识生成概念视觉，不代表产品实拍或认证外观。')).toBeTruthy()
    expect(document.body.textContent).not.toContain('TEXT_GROUNDED')
    expect(screen.queryByText('front.pdf')).toBeNull()
    expect(screen.queryByText('side.pdf')).toBeNull()
    expect(screen.queryByText('unparsed.pdf')).toBeNull()

    await user.click(screen.getByRole('button', { name: '开始生成' }))

    await waitFor(() => expect(port.startCalls).toBe(1))
    expect(port.lastSubmission).toEqual({
      productId,
      generationType: 'PRODUCT_MANUAL',
    })
    expect(localStorage.getItem(activeJobKey)).toBe(jobId)
    expect(await screen.findByText('内容资产已生成')).toBeTruthy()
    expect(screen.getByText('手册中的生成图片均为 AI 概念视觉，不代表产品实拍、认证或已核验外观。')).toBeTruthy()

    expect(screen.getByRole('img', { name: 'hero.png' }).getAttribute('src')).toBe(
      'https://api.test/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000001/content',
    )
    expect(screen.getByTitle('英文 HTML 预览').getAttribute('src')).toBe(
      'https://api.test/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000003/content',
    )
    expect(screen.queryByTitle('中文 HTML 预览')).toBeNull()
    const englishPdf = screen.getByRole('link', { name: '下载英文 PDF' })
    expect(englishPdf.getAttribute('href')).toBe(
      'https://api.test/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000005/content',
    )
    expect(englishPdf.getAttribute('download')).toBe('brochure-en-US.pdf')
    expect(screen.queryByRole('link', { name: '下载中文 PDF' })).toBeNull()
  })

  it('shows poster PNG previews and downloads without manual HTML or PDF outputs', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
    vi.mocked(listProductFiles).mockResolvedValue({
      items: [productFile('poster-file', 'poster.pdf', 'PARSED')], nextCursor: null,
    })
    const port = new WorkflowFake([completedPosterJob()])
    const user = userEvent.setup()
    render(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={port}
        pollIntervalMs={5}
        initialGenerationType="POSTER"
      />,
    )

    await user.selectOptions(await screen.findByLabelText('产品'), productId)
    await screen.findByText('将自动使用该产品已解析的 1 份资料')
    await user.click(screen.getByRole('button', { name: '开始生成' }))

    // 预览用 960 宽的 WebP（原图 1–2 MB 在弹窗里会一行行慢慢画出来）；下载必须仍是原图 PNG。
    expect(await screen.findByRole('img', { name: '英文海报' })).toHaveProperty(
      'src', `https://api.test/api/v1/content-assets/jobs/${jobId}/poster/en-US?w=960`,
    )
    const downloadLink = screen.getByRole('link', { name: '下载英文 PNG' })
    expect(downloadLink.getAttribute('download')).toBe('poster-en-US.png')
    expect(downloadLink.getAttribute('href')).toBe(`https://api.test/api/v1/content-assets/jobs/${jobId}/poster/en-US`)
    expect(screen.queryByRole('img', { name: '中文海报' })).toBeNull()
    expect(screen.queryByRole('link', { name: '下载中文 PNG' })).toBeNull()
    expect(screen.queryByText('HTML 预览')).toBeNull()
    expect(screen.queryByText('PDF 下载')).toBeNull()
  })

  it('does not let a disabled digital-human preselection fetch or preview its materialized asset', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const contentAssetId = '88888888-8888-4888-8888-888888888888'
    const getAssetDownload = vi.fn().mockResolvedValue({
      url: 'https://signed.test/content-asset.mp4?signature=opaque',
      expiresAt: now,
    })

    render(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={new WorkflowFake([completedFixedJob(contentAssetId)])}
        assetClient={{ getAssetDownload }}
        initialGenerationType="DIGITAL_HUMAN"
        initialProductId={productId}
      />,
    )

    expect(await screen.findByText('已生成并存入内容资产库，关闭本窗口后在内容页查看')).toBeTruthy()
    expect(screen.queryByLabelText('数字人讲解视频')).toBeNull()
    expect(screen.queryByRole('link', { name: '下载 MP4' })).toBeNull()
    expect(getAssetDownload).not.toHaveBeenCalled()
  })

  it('locks body scrolling while open and restores the prior overflow value on close', () => {
    document.body.style.overflow = 'scroll'
    const { rerender } = render(
      <ContentAssetWorkflowDialog open onOpenChange={() => {}} port={new WorkflowFake([])} />,
    )
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.querySelector('[role="dialog"]')?.className).toContain('overscroll-contain')

    rerender(<ContentAssetWorkflowDialog open={false} onOpenChange={() => {}} port={new WorkflowFake([])} />)
    expect(document.body.style.overflow).toBe('scroll')
    document.body.style.overflow = ''
  })

  it('shows a clear zero-file state and prevents generation when no parsed file is eligible', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
    vi.mocked(listProductFiles).mockResolvedValue({
      items: [productFile('processing-file', 'processing.pdf', 'PROCESSING')],
      nextCursor: null,
    })
    const port = new WorkflowFake([])
    const user = userEvent.setup()

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} />)
    await user.selectOptions(await screen.findByLabelText('产品'), productId)

    expect(await screen.findByText('该产品还没有解析完成的资料文件，请先在产品资料库上传并解析')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始生成' })).toHaveProperty('disabled', true)
    expect(port.startCalls).toBe(0)
  })

  it('renders only enabled generation types and keeps factory tour and digital human hidden', async () => {
    const port = new WorkflowFake([])
    render(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={port}
        initialGenerationType="DIGITAL_HUMAN"
      />,
    )

    const manualRadio = await screen.findByRole('radio', { name: /产品手册/ })
    expect((manualRadio as HTMLInputElement).checked).toBe(true)
    expect(screen.getByRole('radio', { name: /英文海报/ })).toBeTruthy()
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(screen.queryByRole('radio', { name: /工厂巡礼/ })).toBeNull()
    expect(screen.queryByRole('radio', { name: /数字人讲解/ })).toBeNull()
  })

  it('preselects a canonical product when opened from its detail page', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
    vi.mocked(listProductFiles).mockResolvedValue({
      items: [productFile('parsed-file', 'parsed.pdf', 'PARSED')], nextCursor: null,
    })

    render(<ContentAssetWorkflowDialog
      open
      onOpenChange={() => {}}
      port={new WorkflowFake([])}
      initialProductId={productId}
    />)

    await waitFor(() => expect((screen.getByLabelText('产品') as HTMLSelectElement).value).toBe(productId))
    expect(await screen.findByText('将自动使用该产品已解析的 1 份资料')).toBeTruthy()
  })

  it('clears the old idempotency key when reopening with another generation type', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
    vi.mocked(listProductFiles).mockResolvedValue({
      items: [productFile('retry-file', 'retry.pdf', 'PARSED')],
      nextCursor: null,
    })
    const port = new ReopeningWorkflowFake()
    const user = userEvent.setup()
    const { rerender } = render(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={port}
        initialGenerationType="POSTER"
      />,
    )

    await user.selectOptions(await screen.findByLabelText('产品'), productId)
    await screen.findByText('将自动使用该产品已解析的 1 份资料')
    await user.click(screen.getByRole('button', { name: '开始生成' }))
    await waitFor(() => expect(port.startKeys).toHaveLength(1))
    const firstKey = port.startKeys[0]
    expect(firstKey).toBeTruthy()
    expect(localStorage.getItem(activeOperationKey)).toBe(firstKey)

    rerender(
      <ContentAssetWorkflowDialog
        open={false}
        onOpenChange={() => {}}
        port={port}
        initialGenerationType="PRODUCT_MANUAL"
      />,
    )
    rerender(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={port}
        initialGenerationType="PRODUCT_MANUAL"
      />,
    )

    await waitFor(() => expect(localStorage.getItem(activeOperationKey)).toBeNull())
    const manualRadio = await screen.findByRole('radio', { name: /产品手册/ })
    expect((manualRadio as HTMLInputElement).checked).toBe(true)
    await screen.findByText('将自动使用该产品已解析的 1 份资料')
    await user.click(screen.getByRole('button', { name: '开始生成' }))

    await waitFor(() => expect(port.startKeys).toHaveLength(2))
    expect(port.startKeys[1]).not.toBe(firstKey)
    expect(port.submissions[1]?.generationType).toBe('PRODUCT_MANUAL')
    expect(await screen.findByText('上次提交结果尚未确认，请先恢复原请求，避免重复生成')).toBeTruthy()
  })

  it('uses a Chinese fallback when product loading fails and keeps the raw error in the console', async () => {
    const rawError = new Error('ZodError: invalid product response')
    vi.mocked(listProducts).mockRejectedValueOnce(rawError)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={new WorkflowFake([])} />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('产品列表加载失败，请稍后重试')
    expect(alert.textContent).not.toContain(rawError.message)
    expect(consoleError).toHaveBeenCalledWith('[content-assets] product list loading failed', rawError)
    consoleError.mockRestore()
  })

  it('restores the active job after refresh without uploading or creating another job', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([job('RUNNING', {
      progress: 70,
      statusMessage: '正在输出中英文 PDF',
    })])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} initialProductId={productId} />)
    const user = userEvent.setup()

    expect(await screen.findByText('已恢复上次任务')).toBeTruthy()
    expect(screen.getByText('正在输出中英文 PDF')).toBeTruthy()
    expect(port.startCalls).toBe(0)
    expect(port.getCalls).toBe(1)
    await user.click(screen.getByRole('button', { name: '刷新状态' }))
    await waitFor(() => expect(port.getCalls).toBe(2))
  })

  it('shows an explicit terminal failure and reports incomplete PDF output', async () => {
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
    const failedPort = new WorkflowFake([job('DEAD', {
      errorCode: 'CONTENT_ASSET_RENDER_FAILED',
      statusMessage: 'PDF 渲染失败，请重试',
    })])
    localStorage.setItem(activeJobKey, jobId)
    const { unmount } = render(
      <ContentAssetWorkflowDialog open onOpenChange={() => {}} port={failedPort} pollIntervalMs={5} initialProductId={productId} />,
    )
    expect(await screen.findByText('生成过程中发生错误，请重试')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '复制错误码' }))
    expect(writeText).toHaveBeenCalledWith([
      'errorCode: CONTENT_ASSET_RENDER_FAILED',
      `timestamp: ${now}`,
      `jobId: ${jobId}`,
    ].join('\n'))
    expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('请联系我们')
    await new Promise((resolve) => window.setTimeout(resolve, 20))
    expect(failedPort.getCalls).toBe(1)
    unmount()

    localStorage.setItem(activeJobKey, jobId)
    const incomplete = completedJob().artifacts.filter(({ locale }) => locale !== 'en-US')
    render(<ContentAssetWorkflowDialog
      open
      onOpenChange={() => {}}
      port={new WorkflowFake([{ ...completedJob(), artifacts: incomplete }])}
      pollIntervalMs={60_000}
      initialProductId={productId}
    />)
    expect(await screen.findByText('输出不完整：缺少英文 PDF')).toBeTruthy()
    expect(screen.queryByRole('link', { name: '下载英文 PDF' })).toBeNull()
  })

  it('recovers a persisted submission intent when the Job response was lost', async () => {
    const port = new WorkflowFake([], job('ACCEPTED'))

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} initialProductId={productId} />)

    expect(await screen.findByText('已恢复上次任务')).toBeTruthy()
    expect(screen.getByText('任务已接收')).toBeTruthy()
    expect(port.resumeCalls).toBe(1)
    expect(port.startCalls).toBe(0)
  })

  it('does not recover another product pending intent', async () => {
    const port = new ProductIsolatedWorkflowFake(productId, job('ACCEPTED'))

    render(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={port}
        initialProductId={otherProductId}
      />,
    )

    await waitFor(() => expect(port.resumeProducts).toEqual([otherProductId]))
    expect(screen.queryByText('已恢复上次任务')).toBeNull()
    expect(screen.getByLabelText('产品')).toBeTruthy()
  })

  it('continues polling after one transient GET failure and stops at the terminal state', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([
      job('RUNNING', { progress: 40, statusMessage: '正在生成产品图' }),
      new Error('网络暂时中断'),
      completedJob(),
    ])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={5} initialProductId={productId} />)

    expect(await screen.findByText('正在生成产品图')).toBeTruthy()
    expect(await screen.findByText('内容资产已生成')).toBeTruthy()
    expect(port.getCalls).toBe(3)
    await new Promise((resolve) => window.setTimeout(resolve, 20))
    expect(port.getCalls).toBe(3)
  })

  it('retries an uncertain submission without pretending to cancel a possibly accepted task', async () => {
    const port = new WorkflowFake([], new Error('暂时无法恢复提交'))
    const user = userEvent.setup()

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} initialProductId={productId} />)

    expect(await screen.findByText('暂时无法恢复提交')).toBeTruthy()
    expect(port.clearCalls).toBe(0)
    expect(screen.queryByRole('button', { name: '放弃旧尝试' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '恢复上次提交' }))
    expect(port.resumeCalls).toBe(2)
    expect(port.clearCalls).toBe(0)
    expect(port.startCalls).toBe(0)
  })

  it('maps a fixed-generation configuration failure instead of showing the generic backend message', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([job('DEAD', {
      errorCode: 'AIVO_FACTORY_TOUR_NOT_CONFIGURED',
      statusMessage: '内容资产生成失败',
    })])

    render(
      <ContentAssetWorkflowDialog
        open
        onOpenChange={() => {}}
        port={port}
        initialGenerationType="FACTORY_TOUR"
        initialProductId={productId}
      />,
    )

    expect(await screen.findByText('工厂巡礼功能需要额外视频服务配置，暂未开通')).toBeTruthy()
    expect(screen.queryByText('内容资产生成失败')).toBeNull()
  })

  it('aborts an in-flight poll when the dialog unmounts', async () => {
    const port = new HangingWorkflowFake(job('RUNNING'))
    const { unmount } = render(
      <ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={5} initialProductId={productId} />,
    )

    expect(await screen.findByText('已恢复上次任务')).toBeTruthy()
    await waitFor(() => expect(port.getCalls).toBe(1))
    unmount()
    expect(port.lastSignal?.aborted).toBe(true)
  })

  it('offers to cancel a running task and calls the client once with the active job id', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([job('RUNNING', { progress: 40, statusMessage: '正在生成产品图' })])
    const user = userEvent.setup()

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} initialProductId={productId} />)

    const cancelButton = await screen.findByRole('button', { name: '取消生成' })
    await user.click(cancelButton)

    await waitFor(() => expect(port.cancelCalls).toBe(1))
    expect(port.lastCancelledJobId).toBe(jobId)
  })

  it('does not offer to cancel a terminal job', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([completedJob()])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} initialProductId={productId} />)

    expect(await screen.findByText('内容资产已生成')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '取消生成' })).toBeNull()
  })

  it('renders a neutral cancelled panel instead of the failure panel when the job comes back CANCELLED', async () => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([job('CANCELLED', { statusMessage: '任务已取消' })])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} initialProductId={productId} />)

    expect(await screen.findByText('生成已取消')).toBeTruthy()
    expect(screen.queryByText('生成失败')).toBeNull()
    expect(screen.getByRole('button', { name: '新建任务' })).toBeTruthy()
  })

  it.each(['SUCCEEDED', 'DEAD'] as const)('clears a terminal %s job on close so reopen starts fresh', async (status) => {
    localStorage.setItem(activeJobKey, jobId)
    const port = new WorkflowFake([status === 'SUCCEEDED' ? completedJob() : job('DEAD', { statusMessage: '生成失败' })])
    render(<TerminalHarness port={port} />)
    expect((await screen.findAllByText(status === 'SUCCEEDED' ? '内容资产已生成' : '生成失败')).length).toBeGreaterThan(0)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: '重新打开' }))
    expect(await screen.findByLabelText('产品')).toBeTruthy()
    expect(localStorage.getItem(activeJobKey)).toBeNull()
  })
})

function TerminalHarness({ port }: { port: ContentAssetWorkflowPort }) {
  const [open, setOpen] = useState(true)
  return <><button type="button" onClick={() => setOpen(true)}>重新打开</button><ContentAssetWorkflowDialog open={open} onOpenChange={setOpen} port={port} pollIntervalMs={60_000} initialProductId={productId} /></>
}

class WorkflowFake implements ContentAssetWorkflowPort {
  startCalls = 0
  getCalls = 0
  resumeCalls = 0
  clearCalls = 0
  cancelCalls = 0
  lastCancelledJobId: string | undefined
  cancelResult: ContentAssetJob | Error | undefined
  lastSubmission: ContentAssetGenerationSubmission | undefined
  private readonly statuses: Array<ContentAssetJob | Error>
  private readonly pending: ContentAssetJob | Error | null

  constructor(statuses: Array<ContentAssetJob | Error>, pending: ContentAssetJob | Error | null = null) {
    this.statuses = statuses
    this.pending = pending
  }

  async cancelJob(jobId: string): Promise<ContentAssetJob> {
    this.cancelCalls += 1
    this.lastCancelledJobId = jobId
    if (this.cancelResult instanceof Error) throw this.cancelResult
    return this.cancelResult ?? job('CANCELLED')
  }

  async start(
    submission: ContentAssetGenerationSubmission,
    idempotencyKey: string,
    options?: Readonly<{ signal?: AbortSignal }>,
  ): Promise<ContentAssetJob> {
    void idempotencyKey
    void options
    this.startCalls += 1
    this.lastSubmission = submission
    return job('ACCEPTED')
  }

  async getJob(): Promise<ContentAssetJob> {
    const value = this.statuses[Math.min(this.getCalls, this.statuses.length - 1)]!
    this.getCalls += 1
    if (value instanceof Error) throw value
    return value
  }

  async resumePending(): Promise<ContentAssetJob | null> {
    this.resumeCalls += 1
    if (this.pending instanceof Error) throw this.pending
    return this.pending
  }

  clearPendingIntent(): void {
    this.clearCalls += 1
  }

  hasPendingIntent(): boolean {
    return this.pending !== null
  }

  pendingGenerationType(): ContentAssetGenerationType | null {
    return null
  }

  artifactContentUrl(artifactId: string): string {
    return `https://api.test/api/v1/content-assets/artifacts/${encodeURIComponent(artifactId)}/content`
  }

  posterContentUrl(requestJobId: string, locale: 'zh-CN' | 'en-US', previewWidth?: 960): string {
    const url = `https://api.test/api/v1/content-assets/jobs/${requestJobId}/poster/${locale}`
    return previewWidth === undefined ? url : `${url}?w=${previewWidth}`
  }
}

class ReopeningWorkflowFake implements ContentAssetWorkflowPort {
  readonly startKeys: string[] = []
  readonly submissions: ContentAssetGenerationSubmission[] = []
  resumeCalls = 0

  async start(
    submission: ContentAssetGenerationSubmission,
    idempotencyKey: string,
  ): Promise<ContentAssetJob> {
    this.startKeys.push(idempotencyKey)
    this.submissions.push(submission)
    if (this.startKeys.length === 1) throw new Error('首次提交失败')
    throw new ContentAssetClientError('CONTENT_ASSET_PENDING_SUBMISSION_EXISTS')
  }

  async resumePending(): Promise<ContentAssetJob | null> {
    this.resumeCalls += 1
    return null
  }

  hasPendingIntent(): boolean {
    return true
  }

  pendingGenerationType(): ContentAssetGenerationType | null {
    return null
  }

  clearPendingIntent(): void {}

  async getJob(): Promise<ContentAssetJob> {
    throw new Error('getJob is not expected')
  }

  async cancelJob(): Promise<ContentAssetJob> {
    throw new Error('cancelJob is not expected')
  }

  artifactContentUrl(artifactId: string): string {
    return artifactId
  }

  posterContentUrl(requestJobId: string, locale: 'zh-CN' | 'en-US'): string {
    return `${requestJobId}:${locale}`
  }
}

class HangingWorkflowFake implements ContentAssetWorkflowPort {
  getCalls = 0
  lastSignal: AbortSignal | undefined
  private readonly pending: ContentAssetJob

  constructor(pending: ContentAssetJob) {
    this.pending = pending
  }

  async start(): Promise<ContentAssetJob> {
    throw new Error('start is not expected')
  }

  async resumePending(): Promise<ContentAssetJob> {
    return this.pending
  }

  hasPendingIntent(): boolean {
    return true
  }

  pendingGenerationType(): ContentAssetGenerationType | null {
    return null
  }

  clearPendingIntent(): void {}

  async getJob(_jobId: string, signal?: AbortSignal): Promise<ContentAssetJob> {
    this.getCalls += 1
    this.lastSignal = signal
    return new Promise(() => {})
  }

  async cancelJob(): Promise<ContentAssetJob> {
    throw new Error('cancelJob is not expected')
  }

  artifactContentUrl(artifactId: string): string {
    return artifactId
  }

  posterContentUrl(requestJobId: string, locale: 'zh-CN' | 'en-US'): string {
    return `${requestJobId}:${locale}`
  }
}

class ProductIsolatedWorkflowFake extends WorkflowFake {
  readonly resumeProducts: string[] = []

  constructor(
    private readonly pendingProductId: string,
    private readonly pendingJob: ContentAssetJob,
  ) {
    super([])
  }

  override async resumePending(requestProductId: string): Promise<ContentAssetJob | null> {
    this.resumeProducts.push(requestProductId)
    return requestProductId === this.pendingProductId ? this.pendingJob : null
  }

  override hasPendingIntent(requestProductId: string): boolean {
    return requestProductId === this.pendingProductId
  }

  override pendingGenerationType(): ContentAssetGenerationType | null {
    return null
  }
}

function job(
  status: ContentAssetJob['status'],
  overrides: Partial<ContentAssetJob> = {},
): ContentAssetJob {
  return {
    jobId,
    status,
    progress: 0,
    statusMessage: '任务已接收',
    errorCode: null,
    contentAssetId: null,
    checkpoints: [],
    artifacts: [],
    posterArtifacts: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function completedFixedJob(contentAssetId: string): ContentAssetJob {
  return job('SUCCEEDED', {
    progress: 100,
    statusMessage: '内容资产已生成',
    contentAssetId,
  })
}

function completedJob(): ContentAssetJob {
  return job('SUCCEEDED', {
    progress: 100,
    statusMessage: '内容资产已生成',
    artifacts: [
      artifact('70000000-0000-4000-8000-000000000001', 'GENERATED_IMAGE', null, 'hero.png', 'image/png'),
      artifact('70000000-0000-4000-8000-000000000002', 'HTML', 'zh-CN', 'brochure-zh-CN.html', 'text/html; charset=utf-8'),
      artifact('70000000-0000-4000-8000-000000000003', 'HTML', 'en-US', 'brochure-en-US.html', 'text/html; charset=utf-8'),
      artifact('70000000-0000-4000-8000-000000000004', 'PDF', 'zh-CN', 'brochure-zh-CN.pdf', 'application/pdf'),
      artifact('70000000-0000-4000-8000-000000000005', 'PDF', 'en-US', 'brochure-en-US.pdf', 'application/pdf'),
    ],
  })
}

function completedPosterJob(): ContentAssetJob {
  return job('SUCCEEDED', {
    progress: 100,
    statusMessage: '内容资产已生成',
    artifacts: completedJob().artifacts,
    posterArtifacts: [
      { locale: 'zh-CN', filename: 'poster-zh-CN.png', byteSize: '2048' },
      { locale: 'en-US', filename: 'poster-en-US.png', byteSize: '2049' },
    ],
  })
}

function artifact(
  artifactId: string,
  kind: 'GENERATED_IMAGE' | 'HTML' | 'PDF',
  locale: 'zh-CN' | 'en-US' | null,
  filename: string,
  mimeType: 'image/png' | 'text/html; charset=utf-8' | 'application/pdf',
) {
  return {
    artifactId,
    kind,
    locale,
    filename,
    mimeType,
    byteSize: '7',
    contentPath: `/api/v1/content-assets/artifacts/${artifactId}/content`,
  } as const
}

function product(): ProductView {
  return {
    id: productId,
    name: '智能传感器',
    description: null,
    status: 'ACTIVE',
    knowledgePointCount: 0,
    sourceFileCount: 2,
    version: 1,
    createdAt: now,
    updatedAt: now,
  }
}

function productFile(
  id: string,
  originalName: string,
  status: ProductFileView['status'],
): ProductFileView {
  return {
    id,
    productId,
    originalName,
    mimeType: 'application/pdf',
    size: '1024',
    sha256: 'a'.repeat(64),
    kind: 'DOCUMENT',
    status,
    createdAt: now,
  }
}
