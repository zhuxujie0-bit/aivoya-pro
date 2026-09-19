// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProductView } from '@aivoya/contracts/products'

const mocks = vi.hoisted(() => {
  class TestProductsApiError extends Error {
    constructor(readonly status: number, readonly body: unknown) {
      super(`Products API request failed with HTTP ${status}`)
    }
  }
  class TestProductUploadError extends Error {
    constructor(readonly code: 'UPLOAD_STORAGE_UNREACHABLE' | 'UPLOAD_COMPLETE_FAILED') {
      super(code)
    }
  }
  return {
    uploadProductMaterial: vi.fn(), createProduct: vi.fn(), archiveProduct: vi.fn(), attachProductFile: vi.fn(),
    parseProductFile: vi.fn(), getProductJob: vi.fn(), getProduct: vi.fn(), listProductFiles: vi.fn(),
    listProductKnowledge: vi.fn(), startGrowthRun: vi.fn(), getGrowthRun: vi.fn(),
    getProductDimensionScores: vi.fn(), requestProductProfileImages: vi.fn(), getProductProfileImages: vi.fn(),
    ProductsApiError: TestProductsApiError,
    ProductUploadError: TestProductUploadError,
  }
})

vi.mock('@/lib/products/client', () => ({
  ...mocks,
}))

vi.mock('@/lib/products/analyzed-store', () => ({
  addAnalyzedProduct: vi.fn(), makeThumbnailDataUrl: vi.fn(), newAnalyzedId: vi.fn(),
}))

vi.mock('@/lib/products/growth-run-store', () => ({ setGrowthRunRef: vi.fn() }))

import { UploadPanel } from './UploadPanel'
import { UploadQueueProvider } from './UploadQueueProvider'
import { toast } from 'sonner'
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

/** 已有产品现在是 combobox：先点开下拉，再按下选项（提交走 mousedown，click 时输入框已失焦）。 */
async function pickExistingProduct(name: string) {
  fireEvent.click(screen.getByRole('combobox'))
  fireEvent.mouseDown(await screen.findByRole('button', { name }))
}

function chooseFiles(input: HTMLInputElement, files: File[]) {
  fireEvent.change(input, { target: { files } })
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }))
}

/** 队列行上那个百分比读数，取成数字用来断言单调性与上限。 */
function percentOf(element: HTMLElement): number {
  return Number.parseInt(element.textContent?.replace('%', '') ?? '', 10)
}

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'

describe('UploadPanel canonical material ingestion', () => {
  afterEach(() => { cleanup(); localStorage.removeItem('aivoya_locale') })
  beforeEach(() => {
    vi.clearAllMocks()
    // jsdom 没有实现 scrollIntoView，而确认条一出现就会调它。
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true, writable: true, value: vi.fn(),
    })
    mocks.uploadProductMaterial.mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    mocks.createProduct.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', name: 'manual', description: null })
    mocks.archiveProduct.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', status: 'ARCHIVED' })
    mocks.attachProductFile.mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222', status: 'READY' })
    mocks.parseProductFile.mockResolvedValue({ jobId: '33333333-3333-4333-8333-333333333333', status: 'ACCEPTED' })
    mocks.getProductJob.mockResolvedValue({ status: 'RUNNING', progress: 17 })
    mocks.getProduct.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', name: '真实产品', description: '产品描述' })
    mocks.listProductKnowledge.mockResolvedValue({ items: [] })
    mocks.listProductFiles.mockResolvedValue({ items: [], nextCursor: null })
    mocks.startGrowthRun.mockResolvedValue({ runId: 'growth-run-1' })
    mocks.getGrowthRun.mockResolvedValue({ status: 'done', agents: [] })
    mocks.getProductDimensionScores.mockResolvedValue({ dimensions: [], overview: { items: [] }, materialSummary: { total: 1, parsed: 1 } })
    mocks.requestProductProfileImages.mockResolvedValue(undefined)
    mocks.getProductProfileImages.mockResolvedValue({
      ok: true, productId: '11111111-1111-4111-8111-111111111111',
      avatar: { status: 'empty', message: '' }, cover: { status: 'empty', message: '' },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'LEGACY_PATH_USED' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })))
  })

  it('uses the completion locale for a deferred parse without re-uploading the material', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.getProductJob.mockReturnValueOnce(pending.promise)
    render(<LanguageProvider><LocaleControl /><UploadPanel /></LanguageProvider>)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], '中文资料.pdf', { type: 'application/pdf' })])
    await waitFor(() => expect(mocks.getProductJob).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByTestId('locale-en'))
    await act(async () => pending.resolve({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: { productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222', businessOutcome: 'COMPLETE', blocks: [] },
    }))
    expect(toast.success).toHaveBeenCalledWith('Material read', { description: '中文资料.pdf' })
    expect(mocks.uploadProductMaterial).toHaveBeenCalledOnce()
    expect(mocks.getProductJob).toHaveBeenCalledOnce()
  })

  it('refuses to re-parse a byte-identical material and says which file it skipped', async () => {
    // 静默重复的代价是双份：解析费付两次，知识里多出一条一模一样的条目。
    const bytes = new TextEncoder().encode('identical-manual')
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map((byte) => byte.toString(16).padStart(2, '0')).join('')
    mocks.listProductFiles.mockResolvedValue({ items: [{ id: 'f1', sha256, originalName: '手册.pdf' }], nextCursor: null })
    render(<LanguageProvider><UploadPanel targetProductId={PRODUCT_ID} targetProductName="真实产品" /></LanguageProvider>)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement

    chooseFiles(input, [new File([bytes], '手册副本.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('已跳过重复的文件', expect.objectContaining({
      description: expect.stringContaining('手册副本.pdf'),
    })))
    expect(mocks.uploadProductMaterial).not.toHaveBeenCalled()
  })

  it('lets a genuinely different file through even when the name matches', async () => {
    // 同名修订版是正常的；按名字挡才是错的。
    mocks.listProductFiles.mockResolvedValue({ items: [{ id: 'f1', sha256: 'b'.repeat(64), originalName: '手册.pdf' }], nextCursor: null })
    render(<LanguageProvider><UploadPanel targetProductId={PRODUCT_ID} targetProductName="真实产品" /></LanguageProvider>)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement

    chooseFiles(input, [new File(['revised'], '手册.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.uploadProductMaterial).toHaveBeenCalledTimes(1))
  })

  it('also de-duplicates from the products library entry, where the target is chosen at confirm time', async () => {
    // 这个入口此前完全不去重：选文件那一刻还不知道要传给哪个产品，无从比对。
    const bytes = new TextEncoder().encode('library-duplicate')
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map((byte) => byte.toString(16).padStart(2, '0')).join('')
    mocks.listProductFiles.mockResolvedValue({ items: [{ id: 'f1', sha256, originalName: '已有.pdf' }], nextCursor: null })
    render(
      <LanguageProvider>
        <UploadPanel products={[{ id: PRODUCT_ID, name: '真实产品' } as never]} />
      </LanguageProvider>,
    )
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement

    fireEvent.change(input, { target: { files: [new File([bytes], '又一份.pdf', { type: 'application/pdf' })] } })
    fireEvent.click(screen.getByRole('radio', { name: '添加到已有产品' }))
    await pickExistingProduct('真实产品')
    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('已跳过重复的文件', expect.objectContaining({
      description: expect.stringContaining('又一份.pdf'),
    })))
    expect(mocks.uploadProductMaterial).not.toHaveBeenCalled()
  })

  it('keeps the product name field focused across consecutive keystrokes', async () => {
    /*
      真机上这个输入框「按一下键盘就锁掉」：每敲一个字焦点就跑了，名字得一个字一个字重新点。
      根因是面板外壳组件在渲染函数体内定义，每次 render 都是一个新的组件类型，
      React 因此把整棵确认条子树卸载重建——输入框换了 DOM 节点，焦点自然没了。
      这条测试钉的是「连续输入」这个用户行为本身，不是某一处实现。
    */
    render(<LanguageProvider><UploadPanel /></LanguageProvider>)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], '手册.pdf', { type: 'application/pdf' })] } })

    const field = await screen.findByLabelText('产品名称') as HTMLInputElement
    field.focus()
    expect(document.activeElement).toBe(field)

    for (const typed of ['精', '精密', '精密齿', '精密齿板']) {
      fireEvent.change(screen.getByLabelText('产品名称'), { target: { value: typed } })
      const current = screen.getByLabelText('产品名称') as HTMLInputElement
      expect(current).toBe(field)
      expect(document.activeElement).toBe(current)
      expect(current.value).toBe(typed)
    }
  })

  it('offers only honestly supported required formats and excludes RAR/PPT', () => {
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]')
    const accept = input?.getAttribute('accept') ?? ''
    expect(accept).toContain('.doc')
    expect(accept).toContain('.xls')
    expect(accept).toContain('.zip')
    expect(accept).not.toContain('.rar')
    expect(accept).not.toMatch(/\.ppt(?:,|$)/u)
  })

  it('submits through canonical multipart attach/parse instead of the Base64 product-analysis route', async () => {
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['%PDF-1.7'], 'manual.pdf', { type: 'application/pdf' })

    chooseFiles(input, [file])

    await waitFor(() => expect(mocks.parseProductFile).toHaveBeenCalled())
    expect(mocks.uploadProductMaterial).toHaveBeenCalledWith(file, expect.objectContaining({ onUploadProgress: expect.any(Function) }), expect.any(String))
    expect(mocks.createProduct.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.uploadProductMaterial.mock.invocationCallOrder[0]!)
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/product-analysis/jobs'), expect.anything())
  })

  it('offers an explicit growth-workflow start action only after parsing succeeds', async () => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    mocks.getGrowthRun.mockResolvedValueOnce({ status: 'running', agents: [] })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    const launch = await screen.findByRole('button', { name: '启动增长工作流' })
    expect(mocks.startGrowthRun).not.toHaveBeenCalled()
    fireEvent.click(launch)

    await waitFor(() => expect(mocks.startGrowthRun).toHaveBeenCalledOnce())
    expect(mocks.startGrowthRun).toHaveBeenCalledWith(expect.objectContaining({
      productName: '真实产品', summary: '产品描述',
    }), undefined, expect.stringContaining(':growth-run'))
    expect(await screen.findByText('增长工作流 · 进行中')).toBeTruthy()
  })

  it('产品头像与封面在首份资料解析完成之后才生成，且先把评分算出来', async () => {
    // 这个调用原来挂在 createProduct 的副作用里，产品一建出来就跑——那时没有任何
    // 解析结果，服务端只能拿产品名猜图。顺序也不能反：服务端的 factsProvider 从
    // 已落库的评分投影取事实，而评分是读接口时才算并写库，所以必须先读一次评分。
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })] } })

    // 归属确认阶段：产品还没建，更不该出图。
    expect(mocks.requestProductProfileImages).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))

    await waitFor(() => expect(mocks.requestProductProfileImages).toHaveBeenCalledOnce())
    expect(mocks.requestProductProfileImages).toHaveBeenCalledWith(
      { id: '11111111-1111-4111-8111-111111111111', name: '真实产品' }, 'initial',
    )
    expect(mocks.getProductDimensionScores.mock.invocationCallOrder[0]!)
      .toBeLessThan(mocks.requestProductProfileImages.mock.invocationCallOrder[0]!)
  })

  it('shows the start failure reason inline and never reports a success', async () => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    mocks.startGrowthRun.mockRejectedValueOnce(new mocks.ProductsApiError(503, {
      error: { message: '未配置 OpenAI，无法运行增长工作流。' },
    }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])
    fireEvent.click(await screen.findByRole('button', { name: '启动增长工作流' }))

    expect((await screen.findByRole('alert')).textContent).toContain('未配置 OpenAI，无法运行增长工作流。')
    expect(screen.queryByText('增长工作流 · 已完成')).toBeNull()
  })

  it.each([
    '本期增长工作流额度已用尽，请联系管理员调整额度。',
    '当前租户未开通增长工作流额度，请联系管理员开通。',
  ])('shows the server quota rejection inline: %s', async (message) => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    mocks.startGrowthRun.mockRejectedValueOnce(new mocks.ProductsApiError(429, {
      error: { message },
    }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])
    fireEvent.click(await screen.findByRole('button', { name: '启动增长工作流' }))

    expect((await screen.findByRole('alert')).textContent).toContain(message)
    expect(screen.queryByText('增长工作流 · 已完成')).toBeNull()
  })

  it('does not issue a duplicate start while the first request is in flight', async () => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])
    const launch = await screen.findByRole('button', { name: '启动增长工作流' })

    fireEvent.click(launch)
    fireEvent.click(launch)

    await waitFor(() => expect(mocks.startGrowthRun).toHaveBeenCalledOnce())
  })

  it('shows the server file-verification code as a friendly actionable error', async () => {
    mocks.attachProductFile.mockRejectedValueOnce(new mocks.ProductsApiError(422, { code: 'FILE_TYPE_MISMATCH' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['bad'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('文件扩展名与实际内容不一致。')).toBeTruthy()
  })

  it.each([
    ['UPLOAD_STORAGE_UNREACHABLE', '存储服务不可达，请联系管理员检查对象存储公网地址。'],
    ['UPLOAD_COMPLETE_FAILED', '文件上传确认失败，请重试；若持续失败，请联系管理员检查 CORS 与 ETag 配置。'],
  ] as const)('shows actionable upload-stage message for %s', async (code, message) => {
    mocks.uploadProductMaterial.mockRejectedValue(new mocks.ProductUploadError(code))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    // 结论要等瞬时重试窗口跑完才落定——这里断言的是那句话，不是它多快出现。
    expect(await screen.findByText(message, {}, { timeout: 9_000 })).toBeTruthy()
  }, 15_000)

  it('explains a missing product.parse entitlement without exposing the API code', async () => {
    mocks.parseProductFile.mockRejectedValueOnce(new mocks.ProductsApiError(409, { code: 'PRODUCT_PARSE_NOT_ENTITLED' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('当前租户未开通产品资料解析额度，请联系管理员开通相关权限。')).toBeTruthy()
    expect(document.body.textContent).not.toContain('PRODUCT_PARSE_NOT_ENTITLED')
  })

  it('stops polling and identifies a stalled worker queue', async () => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2',
      status: 'QUEUED', progress: 0, errorCode: 'PRODUCT_PARSE_QUEUE_STALLED',
      result: { failureReason: 'WORKER_UNAVAILABLE' },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('资料已上传，但解析队列长时间未处理，请联系管理员检查 worker 进程。')).toBeTruthy()
    expect(mocks.getProductJob).toHaveBeenCalledTimes(1)
  })

  it('uses only the sanitized worker failure reason in the parse failure message', async () => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2',
      status: 'DEAD', progress: 0, errorCode: 'PRODUCT_PARSE_FAILED', result: { failureReason: 'TIMEOUT' },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析 worker。')).toBeTruthy()
    expect(document.body.textContent).not.toContain('PRODUCT_PARSE_FAILED')
  })

  it('fails the row without leaking internal ids when later product creation fails', async () => {
    mocks.createProduct.mockRejectedValueOnce(new mocks.ProductsApiError(400, { code: 'VALIDATION_FAILED' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('这份资料没有读取成功，换一份再试')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa|VALIDATION_FAILED/u)
    expect(mocks.createProduct).toHaveBeenCalledTimes(1)
    expect(mocks.attachProductFile).not.toHaveBeenCalled()
  })

  /*
    真机现象：同一份 docx 连传两次，一条 95% 解析中，另一条 0% 写着「这份资料没有读取成功，
    换一份再试」。数据库里那天每一条 parse_job 的 business_outcome 都是 COMPLETE，
    file_uploads 里也没有失败的行——失败的那一次根本没在服务端留下任何痕迹。
    也就是说：失败发生在链路上，不在这份资料上，而界面却把责任推给了文件。
  */
  it('一次链路中断不能说成是这份资料的问题，也不能让人去换文件', async () => {
    mocks.uploadProductMaterial.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('这次上传中断了，和这份资料无关，用同一份资料再传一次就行。', {}, { timeout: 9_000 })).toBeTruthy()
    expect(screen.queryByText('这份资料没有读取成功，换一份再试')).toBeNull()
    // 短于重试窗口的中断必须被这一层吃掉，而不是变成两次上传结果不一致的来源。
    expect(mocks.uploadProductMaterial.mock.calls.length).toBeGreaterThan(3)
  }, 15_000)

  it('资料内容本身的问题仍然照原样说，不被链路文案顶掉', async () => {
    mocks.uploadProductMaterial.mockRejectedValueOnce(new mocks.ProductsApiError(415, { code: 'FILE_TYPE_UNSUPPORTED' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('该文件格式不受支持，请上传 DOC / DOCX / XLS / XLSX / PDF / ZIP 或常见图片。')).toBeTruthy()
    expect(screen.queryByText('这次上传中断了，和这份资料无关，用同一份资料再传一次就行。')).toBeNull()
  })

  /*
    PRODUCT_PARSE_JOB_NOT_FOUND 是 getProductJob 自己造出来的 404：它读产品的解析任务
    列表，没找到刚受理的 job 就抛。列表落后一两拍时把它当成服务端的终审，就会出现
    「后台 COMPLETE、界面写着没读取成功」——同一份文件两次上传结果不一致正是这么来的。
  */
  it('解析任务列表暂时读不到刚受理的任务时不能判这一行死刑', async () => {
    mocks.getProductJob
      .mockRejectedValueOnce(new mocks.ProductsApiError(404, { code: 'PRODUCT_PARSE_JOB_NOT_FOUND' }))
      .mockRejectedValueOnce(new mocks.ProductsApiError(404, { code: 'PRODUCT_PARSE_JOB_NOT_FOUND' }))
      .mockResolvedValue({
        id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
        result: {
          productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
          businessOutcome: 'COMPLETE', blocks: [],
        },
      })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('已读取完整', {}, { timeout: 9_000 })).toBeTruthy()
    expect(screen.queryByText('这份资料没有读取成功，换一份再试')).toBeNull()
  }, 15_000)

  /*
    服务端 claimInitial 是 createMany({ skipDuplicates }) 且要求两行都是新建的：
    avatar/cover 行一旦存在（哪怕是 FAILED）就再也抢不到 claim，mode:"initial" 等于
    永远不会有第二次尝试。真机上出图服务短暂不可达，代价就是这个产品终身没有封面。
  */
  it('之前出图失败过的产品改用 manual 重新生成，而不是再发一次注定被跳过的 initial', async () => {
    mocks.getProductProfileImages.mockResolvedValue({
      ok: true, productId: '11111111-1111-4111-8111-111111111111',
      avatar: { status: 'failed', message: '头像生成失败' }, cover: { status: 'failed', message: '封面图生成失败' },
    })
    mocks.getProductJob.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.requestProductProfileImages).toHaveBeenCalled())
    expect(mocks.requestProductProfileImages).toHaveBeenCalledWith(
      { id: '11111111-1111-4111-8111-111111111111', name: '真实产品' }, 'manual',
    )
  })

  it('没失败过的产品保持 initial 的幂等语义，不覆盖已有的图', async () => {
    mocks.getProductProfileImages.mockResolvedValue({
      ok: true, productId: '11111111-1111-4111-8111-111111111111',
      avatar: { status: 'ready', mimeType: 'image/png', byteSize: 1, contentPath: '/a', updatedAt: '2026-09-14T00:00:00.000Z' },
      cover: { status: 'ready', mimeType: 'image/png', byteSize: 1, contentPath: '/c', updatedAt: '2026-09-14T00:00:00.000Z' },
    })
    mocks.getProductJob.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.requestProductProfileImages).toHaveBeenCalled())
    expect(mocks.requestProductProfileImages).toHaveBeenCalledWith(
      { id: '11111111-1111-4111-8111-111111111111', name: '真实产品' }, 'initial',
    )
  })

  it('retries a lost Product response with the same idempotency key before attaching once', async () => {
    mocks.createProduct.mockRejectedValueOnce(new TypeError('response lost'))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.attachProductFile).toHaveBeenCalledOnce())
    expect(mocks.createProduct).toHaveBeenCalledTimes(2)
    expect(mocks.createProduct.mock.calls[0]?.[2]).toBe(mocks.createProduct.mock.calls[1]?.[2])
    expect(mocks.attachProductFile).toHaveBeenCalledTimes(1)
  })

  it('retries transient job polling and completes with the evidence outcome', async () => {
    mocks.getProductJob
      .mockRejectedValueOnce(new TypeError('temporary network failure'))
      .mockResolvedValueOnce({
        id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
        result: {
          productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
          businessOutcome: 'COMPLETE', blocks: [],
        },
      })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })])

    // 读取结论跟着队列行走：那块把原文又铺一遍的证据面板撤了，结论本身留着。
    expect(await screen.findByText('已读取完整', {}, { timeout: 4_000 })).toBeTruthy()
    expect(screen.getByText('这份资料的内容已经全部读取。')).toBeTruthy()
    expect(screen.queryByText('本次上传的读取结果')).toBeNull()
    expect(mocks.getProductJob).toHaveBeenCalledTimes(2)
  })

  it('names what is still missing when a picture-heavy material is only half read', async () => {
    // 「图片还没读」是别处没有的信息，不能因为撤掉面板就一起丢了。
    mocks.getProductJob.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'NEEDS_VISION', blocks: [],
      },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], '画册.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('正在读取图片内容', {}, { timeout: 4_000 })).toBeTruthy()
    expect(screen.getByText('这份资料以图片为主，图片内容仍在读取。')).toBeTruthy()
  })

  it('排队中的任务不把进度条打回去——上传已经做完的那一段不能被抹掉', async () => {
    /*
      原来这里钉的是「服务端报 0 就显示 0%」。那正是铭哥看到的跳变：上传阶段已经走到
      48%，一进解析就归零。现在上传和解析共用同一条单调的刻度，受理时的 0 落在解析
      跑道的起点上，所以百分比只会停住、不会倒退。
    */
    mocks.getProductJob.mockResolvedValue({ status: 'ACCEPTED', progress: 0 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'queued.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.parseProductFile).toHaveBeenCalled())
    expect(await screen.findByText('已上传，排队中')).toBeTruthy()
    expect(percentOf(await screen.findByTestId('queue-progress-percent'))).toBeGreaterThan(0)
    // 同一个「排队中」原来在同一行说了两遍，现在只留信息更全的那一条。
    expect(screen.queryByText('排队中')).toBeNull()
  })

  it('解析开跑后进度条自己在动，不等下一个离散节点', async () => {
    /*
      后端全程只在 0/5/25/75/95 这五个点上报，节点之间完全没有信号。原来这里钉的是
      「原样显示服务端报的数字」，于是节点之间进度条是死的。现在节点之间有自动爬行：
      服务端一直报同一个值，条也必须在动。
    */
    mocks.getProductJob.mockResolvedValue({ status: 'RUNNING', progress: 25 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'low-progress.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.parseProductFile).toHaveBeenCalled())
    const readout = await screen.findByTestId('queue-progress-percent')
    const first = percentOf(readout)
    await waitFor(() => expect(percentOf(readout)).toBeGreaterThan(first), { timeout: 4_000 })
    expect(screen.queryByTestId('image-progress')).toBeNull()
  })

  it('进度条只增不减，而且解析真正完成之前绝不显示 100%', async () => {
    /*
      两条铁律钉在一起：倒退比没有进度条更伤信任；100% 只能由 SUCCEEDED 这个真实事件给出。
      这里让服务端一路停在 95——那正是铭哥看到「一来就停在 95%」的那个节点——并确认
      界面既没有因此顶到 100，也没有因为爬行而停下来。
    */
    mocks.getProductJob.mockResolvedValue({ status: 'RUNNING', progress: 95 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'tail.pdf', { type: 'application/pdf' })])

    await waitFor(() => expect(mocks.parseProductFile).toHaveBeenCalled())
    const readout = await screen.findByTestId('queue-progress-percent')
    const samples: number[] = []
    for (let round = 0; round < 6; round += 1) {
      samples.push(percentOf(readout))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    }
    samples.push(percentOf(readout))
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]!).toBeGreaterThanOrEqual(samples[index - 1]!)
    }
    expect(Math.max(...samples)).toBeLessThan(100)
    // 后端把这一段报成 95，界面却只走到 90 以下——剩下的跑道留给它后面那段没有信号的尾巴。
    expect(Math.max(...samples)).toBeLessThan(90)
    expect(screen.queryByText('已读取')).toBeNull()
  })

  it('SUCCEEDED 之后才补到 100%', async () => {
    mocks.getProductJob.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: { productId: PRODUCT_ID, productFileId: '22222222-2222-4222-8222-222222222222' },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'complete.pdf', { type: 'application/pdf' })])

    const readout = await screen.findByTestId('queue-progress-percent')
    await waitFor(() => expect(percentOf(readout)).toBe(100), { timeout: 4_000 })
  })

  it('失败时进度条停住，既不继续爬也不归零', async () => {
    /*
      归零是另一种形式的倒退，而且它抹掉了「走到哪一步才失败的」这个唯一有用的信息。
      失败后的正确行为是冻结在最后一个值上，并换成失败态的颜色。
    */
    // 先让它真的跑起来一拍，失败才有「停在哪里」可言。
    mocks.getProductJob.mockResolvedValueOnce({ status: 'RUNNING', progress: 25 })
    mocks.getProductJob.mockResolvedValue({
      status: 'DEAD', progress: 0, errorCode: 'PRODUCT_PARSE_FAILED', result: { failureReason: 'TIMEOUT' },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'dead.pdf', { type: 'application/pdf' })])

    await screen.findByText('资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析 worker。', {}, { timeout: 4_000 })
    const readout = screen.getByTestId('queue-progress-percent')
    const frozen = percentOf(readout)
    expect(frozen).toBeGreaterThan(0)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1_400)) })
    expect(percentOf(readout)).toBe(frozen)
    expect(screen.getByTestId('queue-progress-bar').className).toContain('bg-danger')
  })

  it('renders the server-reported completed image count during parsing', async () => {
    mocks.getProductJob.mockResolvedValue({
      status: 'RUNNING', progress: 25, imageProgress: { completed: 17, total: 69 },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'catalog.pdf', { type: 'application/pdf' })])

    expect((await screen.findByTestId('image-progress')).textContent).toContain('已读 17 张 / 共 69 张图')
  })

  it('still tells waiting apart from running, in a single line per queue item', async () => {
    /*
      队列行原来并排放两条状态：阶段 +（几乎同义的）作业状态。现在只留阶段这一条，
      但「在排队」和「在解析」仍然必须能分辨——这里守的是这个区分，不是那两条文案。
      作业的 ACCEPTED / QUEUED 之分是队列内部实现，对用户没有区别，所以不再表达。
    */
    mocks.getProductJob.mockResolvedValue({ status: 'QUEUED', progress: 0 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'queued-label.pdf', { type: 'application/pdf' })])
    await waitFor(() => expect(mocks.parseProductFile).toHaveBeenCalled())
    expect(await screen.findByText('已上传，排队中')).toBeTruthy()
    expect(screen.queryByText('已入队')).toBeNull()

    cleanup()
    vi.clearAllMocks()
    mocks.uploadProductMaterial.mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    mocks.createProduct.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', name: 'manual', description: null })
    mocks.attachProductFile.mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222', status: 'READY' })
    mocks.parseProductFile.mockResolvedValue({ jobId: '33333333-3333-4333-8333-333333333333', status: 'ACCEPTED' })
    mocks.getProductJob.mockResolvedValue({ status: 'RUNNING', progress: 17 })
    render(<UploadPanel />)
    const runningInput = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(runningInput, [new File(['pdf'], 'running-label.pdf', { type: 'application/pdf' })])
    await waitFor(() => expect(mocks.parseProductFile).toHaveBeenCalled())
    expect(await screen.findByText('解析中')).toBeTruthy()
    expect(screen.queryByText('已上传，排队中')).toBeNull()
  })

  it('rejects a successful job whose product id does not match the uploaded product', async () => {
    mocks.getProductJob.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'SUCCEEDED', progress: 100,
      result: {
        productId: '99999999-9999-4999-8999-999999999999', productFileId: '22222222-2222-4222-8222-222222222222',
        businessOutcome: 'COMPLETE', blocks: [],
      },
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'wrong-product.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('解析任务返回了不匹配的产品资料')).toBeTruthy()
  })

  it('confirms a multi-file default as one product and binds every file to it', async () => {
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [
      new File(['one'], 'Pump-spec.pdf', { type: 'application/pdf' }),
      new File(['two'], 'Pump-manual.pdf', { type: 'application/pdf' }),
    ] } })

    expect(mocks.uploadProductMaterial).not.toHaveBeenCalled()
    expect(mocks.createProduct).not.toHaveBeenCalled()
    expect(screen.getByRole('radio', { name: '新建产品' })).toHaveProperty('checked', true)
    expect(screen.getByRole('textbox', { name: '产品名称' })).toHaveProperty('value', 'Pump')
    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))

    await waitFor(() => expect(mocks.attachProductFile).toHaveBeenCalledTimes(2))
    expect(mocks.createProduct).toHaveBeenCalledTimes(1)
    expect(mocks.attachProductFile.mock.calls.every(([productId]) => productId === '11111111-1111-4111-8111-111111111111')).toBe(true)
  })

  it('一次选中的多份资料只能归入同一个产品——没有「各自独立」这条路', async () => {
    // 「各自独立」（N 份资料建 N 个产品）和真实用法相反：用户手里通常是
    // 「某一个产品的一堆资料」。这条断言看住它不会被重新加回来。
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [
      new File(['one'], 'one.pdf', { type: 'application/pdf' }),
      new File(['two'], 'two.pdf', { type: 'application/pdf' }),
    ] } })

    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(screen.queryByRole('radio', { name: '各自独立' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))

    await waitFor(() => expect(mocks.attachProductFile).toHaveBeenCalledTimes(2))
    expect(mocks.createProduct).toHaveBeenCalledTimes(1)
  })

  it('appends to the selected product without creating a product', async () => {
    const existingProduct = { id: '99999999-9999-4999-8999-999999999999', name: '已有产品' } as ProductView
    render(<UploadPanel products={[existingProduct]} />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'append.pdf', { type: 'application/pdf' })] } })
    fireEvent.click(screen.getByRole('radio', { name: '添加到已有产品' }))
    await pickExistingProduct('已有产品')
    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))

    await waitFor(() => expect(mocks.attachProductFile).toHaveBeenCalledOnce())
    expect(mocks.createProduct).not.toHaveBeenCalled()
    expect(mocks.attachProductFile).toHaveBeenCalledWith(existingProduct.id, expect.any(String), undefined, expect.any(String))
  })

  it('产品详情页入口也要确认一次才上传，不再选完文件就自己跑起来', async () => {
    // 两个入口的行为曾经不一致：产品库首页会弹归属确认，产品详情页的「添加资料」
    // 选完文件直接开传。铭哥因此以为分类入库根本没实现。归属虽然已经定死，
    // 也仍然要停一下——「选完文件永远还有一步确认」是这里要守住的心智。
    const target = '99999999-9999-4999-8999-999999999999'
    render(<UploadPanel compact targetProductId={target} targetProductName="灭蚊器" />)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'add.pdf', { type: 'application/pdf' })] } })

    expect(mocks.uploadProductMaterial).not.toHaveBeenCalled()
    expect(screen.getByTestId('assignment-confirmation').textContent).toContain('灭蚊器')
    expect(screen.queryAllByRole('radio')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))
    await waitFor(() => expect(mocks.attachProductFile).toHaveBeenCalledOnce())
    expect(mocks.createProduct).not.toHaveBeenCalled()
    expect(mocks.attachProductFile).toHaveBeenCalledWith(target, expect.any(String), undefined, expect.any(String))
  })

  it('确认条一出现就把自己滚进视线——它可能在首屏往下 20 屏的位置', async () => {
    // 生产实测：「添加资料」按钮在 y=235，确认条渲染在 y=19,979。用户点了按钮、
    // 选完文件，从他的视角看什么都没发生。
    const scrollIntoView = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true, writable: true, value: scrollIntoView,
    })
    render(<UploadPanel compact targetProductId="99999999-9999-4999-8999-999999999999" targetProductName="灭蚊器" />)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement

    expect(scrollIntoView).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'add.pdf', { type: 'application/pdf' })] } })

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1))
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByTestId('assignment-confirmation'))
  })

  it('产品库首页的归属确认条同样会滚进视线', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true, writable: true, value: scrollIntoView,
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'first.pdf', { type: 'application/pdf' })] } })

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1))
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByTestId('assignment-confirmation'))
    // 确认条还在的时候不该反复滚——依赖是"是否可见"，不是每次 render。
    fireEvent.change(screen.getByRole('textbox', { name: '产品名称' }), { target: { value: '灭蚊器' } })
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('explains a file-too-large upload failure instead of using the fallback message', async () => {
    mocks.uploadProductMaterial.mockRejectedValueOnce(new mocks.ProductsApiError(413, { code: 'FILE_TOO_LARGE' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'large.pdf', { type: 'application/pdf' })])

    expect(await screen.findByText('文件超过可上传上限，请压缩或拆分后再试。')).toBeTruthy()
    expect(screen.queryByText('这份资料没有读取成功，换一份再试')).toBeNull()
  })

  it('copies safe diagnostic fields for a parse failure without signed URLs', async () => {
    mocks.getProductJob.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.prepare-evidence.v2', status: 'DEAD', progress: 0,
      errorCode: 'PRODUCT_PARSE_FAILED', result: { failureReason: 'TIMEOUT' },
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], 'timeout.pdf', { type: 'application/pdf' })])

    await screen.findByText('资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析 worker。')
    fireEvent.click(screen.getByRole('button', { name: '复制诊断信息' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
    const diagnostic = String(writeText.mock.calls[0]?.[0])
    expect(diagnostic).toContain('jobId: 33333333-3333-4333-8333-333333333333')
    expect(diagnostic).toContain('errorCode: PRODUCT_PARSE_FAILED')
    expect(diagnostic).not.toContain('https://')
  })

  it('keeps at most three file uploads in flight', async () => {
    let inFlight = 0
    let maximum = 0
    const releases: Array<() => void> = []
    mocks.uploadProductMaterial.mockImplementation(async () => {
      inFlight += 1
      maximum = Math.max(maximum, inFlight)
      await new Promise<void>((resolve) => releases.push(resolve))
      inFlight -= 1
      return 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [
      new File(['1'], 'one.pdf', { type: 'application/pdf' }),
      new File(['2'], 'two.pdf', { type: 'application/pdf' }),
      new File(['3'], 'three.pdf', { type: 'application/pdf' }),
      new File(['4'], 'four.pdf', { type: 'application/pdf' }),
    ] } })
    fireEvent.click(screen.getByRole('button', { name: '开始上传' }))

    await waitFor(() => expect(maximum).toBe(3))
    expect(inFlight).toBe(3)
    releases.splice(0).forEach((release) => release())
    await waitFor(() => expect(mocks.uploadProductMaterial).toHaveBeenCalledTimes(4))
  })

  it('切到别的板块再回来，解析进度还在', async () => {
    // 用 Provider 包住，并让面板可以像换路由那样单独卸载——工作台还开着，只是页面换了。
    function Workbench({ onProducts }: { onProducts: boolean }) {
      return (
        <UploadQueueProvider>
          <LanguageProvider>{onProducts ? <UploadPanel /> : <div>别的板块</div>}</LanguageProvider>
        </UploadQueueProvider>
      )
    }

    const pending = Promise.withResolvers<unknown>()
    mocks.getProductJob.mockReturnValue(pending.promise)
    const view = render(<Workbench onProducts />)

    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    chooseFiles(input, [new File(['pdf'], '跨板块资料.pdf', { type: 'application/pdf' })])
    await screen.findByText('跨板块资料.pdf')

    // 离开产品资料库：面板卸载，但 Provider 还在——正如在工作台里点到「内容资产」。
    view.rerender(<Workbench onProducts={false} />)
    expect(screen.queryByText('跨板块资料.pdf')).toBeNull()

    // 回来：队列必须还在。此前队列 state 和轮询守卫都在面板内部，这一步会是空的。
    view.rerender(<Workbench onProducts />)
    expect(await screen.findByText('跨板块资料.pdf')).toBeTruthy()
  })
})

function LocaleControl() {
  const { setLocale } = useLanguage()
  return <button data-testid="locale-en" onClick={() => setLocale('en')}>English</button>
}
