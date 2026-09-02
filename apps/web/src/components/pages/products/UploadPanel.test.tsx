// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createProductWithFile,
  getProductJob,
  parseProductFile,
} from '@/lib/products/client'
import { UploadPanel } from './UploadPanel'

vi.mock('@/lib/products/client', () => ({
  createProductWithFile: vi.fn(),
  getProductJob: vi.fn(),
  parseProductFile: vi.fn(),
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '22222222-2222-4222-8222-222222222222'
const JOB_ID = '33333333-3333-4333-8333-333333333333'

beforeEach(() => {
  vi.mocked(createProductWithFile).mockResolvedValue({
    product: { id: PRODUCT_ID },
    file: { id: FILE_ID, productId: PRODUCT_ID, originalName: 'manual.pdf' },
  } as never)
  vi.mocked(parseProductFile).mockResolvedValue({ jobId: JOB_ID, status: 'ACCEPTED' })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('UploadPanel canonical product evidence flow', () => {
  it('advertises only formats accepted by the canonical upload API', async () => {
    const user = userEvent.setup()
    const { container } = render(<UploadPanel />)
    const input = container.querySelector('input[type="file"]')!

    expect(input.getAttribute('accept')).toBe('.pdf,.docx,.xlsx,.pptx,.png,.jpg,.jpeg,.webp,.mp4,.mov,.txt,.csv,.zip')
    await user.upload(input, new File(['legacy'], 'legacy.doc', { type: 'application/msword' }))
    expect(createProductWithFile).not.toHaveBeenCalled()
  })

  it('uploads, attaches, then submits the default V2 baseline parse in order', async () => {
    const user = userEvent.setup()
    const { container } = render(<UploadPanel />)
    const file = new File(['manual'], 'manual.pdf', { type: 'application/pdf' })
    const created = vi.fn()
    window.addEventListener('aivoya:product-created', created, { once: true })

    await user.upload(container.querySelector('input[type="file"]')!, file)

    await waitFor(() => expect(parseProductFile).toHaveBeenCalledWith(
      PRODUCT_ID,
      FILE_ID,
      {},
      expect.objectContaining({ idempotencyKey: `product-evidence:${PRODUCT_ID}:${FILE_ID}` }),
    ))
    expect(createProductWithFile).toHaveBeenCalledWith({ name: 'manual', file })
    expect(createProductWithFile.mock.invocationCallOrder[0]).toBeLessThan(parseProductFile.mock.invocationCallOrder[0]!)
    expect(created).toHaveBeenCalledOnce()
    expect(screen.getByText('任务已接收')).toBeTruthy()
  })

  it('keeps a concrete upload failure visible in the queue', async () => {
    vi.mocked(createProductWithFile).mockRejectedValueOnce(new Error('上传服务不可用'))
    const user = userEvent.setup()
    const { container } = render(<UploadPanel />)
    const file = new File(['manual'], 'manual.pdf', { type: 'application/pdf' })

    await user.upload(container.querySelector('input[type="file"]')!, file)

    expect(await screen.findByText('上传服务不可用')).toBeTruthy()
    expect(parseProductFile).not.toHaveBeenCalled()
    expect(getProductJob).not.toHaveBeenCalled()
  })
})
