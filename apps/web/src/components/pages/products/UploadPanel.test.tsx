// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  class TestProductsApiError extends Error {
    constructor(readonly status: number, readonly body: unknown) {
      super(`Products API request failed with HTTP ${status}`)
    }
  }
  return {
    uploadProductMaterial: vi.fn(), createProduct: vi.fn(), attachProductFile: vi.fn(),
    startProductFileParse: vi.fn(), getJob: vi.fn(), listProductFiles: vi.fn(),
    ProductsApiError: TestProductsApiError,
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

describe('UploadPanel canonical material ingestion', () => {
  afterEach(() => cleanup())
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.uploadProductMaterial.mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    mocks.createProduct.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', name: 'manual', description: null })
    mocks.attachProductFile.mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222', status: 'READY' })
    mocks.startProductFileParse.mockResolvedValue({ jobId: '33333333-3333-4333-8333-333333333333', status: 'ACCEPTED' })
    mocks.getJob.mockResolvedValue({ status: 'RUNNING', progress: 17 })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'LEGACY_PATH_USED' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })))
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

    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => expect(mocks.startProductFileParse).toHaveBeenCalled())
    expect(mocks.uploadProductMaterial).toHaveBeenCalledWith(file, undefined, expect.any(String))
    expect(mocks.uploadProductMaterial.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.createProduct.mock.invocationCallOrder[0]!)
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/product-analysis/jobs'), expect.anything())
  })

  it('shows the server file-verification code as a friendly actionable error', async () => {
    mocks.attachProductFile.mockRejectedValueOnce(new mocks.ProductsApiError(422, { code: 'FILE_TYPE_MISMATCH' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['bad'], 'manual.pdf', { type: 'application/pdf' })] } })

    expect(await screen.findByText('文件扩展名、MIME 与实际签名不一致。')).toBeTruthy()
  })

  it('shows a completed upload id when later product creation fails without duplicating Product', async () => {
    mocks.createProduct.mockRejectedValueOnce(new mocks.ProductsApiError(400, { code: 'VALIDATION_FAILED' }))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })] } })

    expect(await screen.findByText(/upload aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/u)).toBeTruthy()
    expect(mocks.createProduct).toHaveBeenCalledTimes(1)
    expect(mocks.attachProductFile).not.toHaveBeenCalled()
  })

  it('retries a lost Product response with the same idempotency key before attaching once', async () => {
    mocks.createProduct.mockRejectedValueOnce(new TypeError('response lost'))
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })] } })

    await waitFor(() => expect(mocks.attachProductFile).toHaveBeenCalledOnce())
    expect(mocks.createProduct).toHaveBeenCalledTimes(2)
    expect(mocks.createProduct.mock.calls[0]?.[2]).toBe(mocks.createProduct.mock.calls[1]?.[2])
    expect(mocks.attachProductFile).toHaveBeenCalledTimes(1)
  })

  it('retries transient job polling and completes only after canonical PARSED is visible', async () => {
    mocks.getJob
      .mockRejectedValueOnce(new TypeError('temporary network failure'))
      .mockResolvedValueOnce({
        id: '33333333-3333-4333-8333-333333333333', type: 'product.parse.v1', status: 'SUCCEEDED', progress: 100,
        result: { productId: '11111111-1111-4111-8111-111111111111', productFileId: '22222222-2222-4222-8222-222222222222', knowledgeVersionCount: 1 },
      })
    mocks.listProductFiles.mockResolvedValue({
      items: [{ id: '22222222-2222-4222-8222-222222222222', status: 'PARSED', originalName: 'manual.pdf' }], nextCursor: null,
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'manual.pdf', { type: 'application/pdf' })] } })

    expect(await screen.findByText('1 条 Knowledge', {}, { timeout: 4_000 })).toBeTruthy()
    expect(mocks.getJob).toHaveBeenCalledTimes(2)
  })

  it('resets accepted parse progress to server zero instead of presenting a fixed percentage', async () => {
    mocks.getJob.mockResolvedValue({ status: 'ACCEPTED', progress: 0 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'queued.pdf', { type: 'application/pdf' })] } })

    await waitFor(() => expect(mocks.startProductFileParse).toHaveBeenCalled())
    expect(await screen.findByText('0%')).toBeTruthy()
    expect(screen.getByText('排队中')).toBeTruthy()
    expect(screen.queryByText('60%')).toBeNull()
  })

  it('renders a low running percentage exactly as reported by the parse job', async () => {
    mocks.getJob.mockResolvedValue({ status: 'RUNNING', progress: 17 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'low-progress.pdf', { type: 'application/pdf' })] } })

    await waitFor(() => expect(mocks.startProductFileParse).toHaveBeenCalled())
    expect(await screen.findByText('17%')).toBeTruthy()
  })

  it('renders queued and running task states from the server instead of collapsing them', async () => {
    mocks.getJob.mockResolvedValue({ status: 'QUEUED', progress: 0 })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'queued-label.pdf', { type: 'application/pdf' })] } })
    await waitFor(() => expect(mocks.startProductFileParse).toHaveBeenCalled())
    expect(await screen.findByText('已入队')).toBeTruthy()

    cleanup()
    vi.clearAllMocks()
    mocks.uploadProductMaterial.mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    mocks.createProduct.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', name: 'manual', description: null })
    mocks.attachProductFile.mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222', status: 'READY' })
    mocks.startProductFileParse.mockResolvedValue({ jobId: '33333333-3333-4333-8333-333333333333', status: 'ACCEPTED' })
    mocks.getJob.mockResolvedValue({ status: 'RUNNING', progress: 17 })
    render(<UploadPanel />)
    const runningInput = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(runningInput, { target: { files: [new File(['pdf'], 'running-label.pdf', { type: 'application/pdf' })] } })
    await waitFor(() => expect(mocks.startProductFileParse).toHaveBeenCalled())
    expect(await screen.findByText('解析中')).toBeTruthy()
  })

  it('rejects a successful job whose product id does not match the uploaded product', async () => {
    mocks.getJob.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333', type: 'product.parse.v1', status: 'SUCCEEDED', progress: 100,
      result: { productId: '99999999-9999-4999-8999-999999999999', productFileId: '22222222-2222-4222-8222-222222222222', knowledgeVersionCount: 1 },
    })
    mocks.listProductFiles.mockResolvedValue({
      items: [{ id: '22222222-2222-4222-8222-222222222222', status: 'PARSED', originalName: 'manual.pdf' }], nextCursor: null,
    })
    render(<UploadPanel />)
    const input = screen.getByLabelText('上传产品资料').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['pdf'], 'wrong-product.pdf', { type: 'application/pdf' })] } })

    expect(await screen.findByText('解析任务返回了不匹配的产品资料')).toBeTruthy()
  })
})
