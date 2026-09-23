// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getProductProfileImages, requestProductProfileImages } from '@/lib/products/client'
import { invalidateResourceCache } from '@/lib/cache/resource-cache'
import { useProductProfileImages } from './useProductProfileImages'

vi.mock('@/lib/products/client', () => ({
  getProductProfileImages: vi.fn(),
  requestProductProfileImages: vi.fn(async () => undefined),
}))

function Probe({ id }: { id: string }) {
  const images = useProductProfileImages(id, '测试产品')
  return <div data-testid="out">{images?.cover?.status ?? 'none'}</div>
}

const ready = { avatar: { status: 'ready', url: 'a' }, cover: { status: 'ready', url: 'c' } }
const pending = { avatar: { status: 'pending' }, cover: { status: 'pending' } }

beforeEach(() => { invalidateResourceCache() })
afterEach(() => { cleanup(); vi.resetAllMocks() })

/**
 * 这个 hook 是**每张产品卡片各调一次**的：产品资料库十几个产品就是十几次独立请求，
 * 切走再切回来全部重发。下面这两条分别守住"该省的省掉"和"不该省的一次都不能少"。
 */
describe('产品图状态的跨路由缓存', () => {
  it('图已出好时，切回来首帧直接有值且不再请求', async () => {
    vi.mocked(getProductProfileImages).mockResolvedValue(ready as never)

    const first = render(<Probe id="p1" />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('ready'))
    expect(getProductProfileImages).toHaveBeenCalledTimes(1)
    first.unmount()

    // 模拟切走再切回：组件卸载过，但缓存活在模块作用域里。
    render(<Probe id="p1" />)
    expect(screen.getByTestId('out').textContent).toBe('ready')
    // 十几张卡片时，这一条省掉的就是十几个往返。
    expect(getProductProfileImages).toHaveBeenCalledTimes(1)
  })

  it('图还在生成中时必须继续轮询，不能因为有缓存就不问了', async () => {
    // 这是加缓存最容易踩的坑：把"生成中"也当成可复用的结果，用户会永远停在生成中。
    vi.mocked(getProductProfileImages).mockResolvedValue(pending as never)

    const first = render(<Probe id="p2" />)
    await waitFor(() => expect(getProductProfileImages).toHaveBeenCalledTimes(1))
    first.unmount()

    render(<Probe id="p2" />)
    await waitFor(() => expect(getProductProfileImages).toHaveBeenCalledTimes(2))
  })

  /**
   * 列表页平时关着自动重试（怕出图服务一抖、一屏十几张卡同时重试），
   * 但「被中断」不是服务的问题——是持有任务的进程被部署重启杀掉了。
   * 不对这一类放开，服务端把僵尸行回收成 failed 之后，列表页的卡片仍然没有任何恢复手段。
   */
  it('列表页读到「被中断」时自动补发一次重试', async () => {
    const interrupted = { status: 'failed', message: '生成过程被中断。', reason: 'interrupted' }
    vi.mocked(getProductProfileImages).mockResolvedValue({ avatar: interrupted, cover: interrupted } as never)

    render(<Probe id="p5" />)

    await waitFor(() => expect(requestProductProfileImages).toHaveBeenCalledWith({ id: 'p5', name: '测试产品' }, 'manual'))
    expect(requestProductProfileImages).toHaveBeenCalledTimes(1)
  })

  it('列表页读到真正的失败时不自动重试——那才是需要人来看的情况', async () => {
    const failed = { status: 'failed', message: '暂时无法生成产品视觉素材，请稍后重试。' }
    vi.mocked(getProductProfileImages).mockResolvedValue({ avatar: failed, cover: failed } as never)

    render(<Probe id="p6" />)

    await waitFor(() => expect(getProductProfileImages).toHaveBeenCalledWith('p6'))
    // 给异步链一点时间：若有重试，它会在读取落地后的同一拍发出。
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(requestProductProfileImages).not.toHaveBeenCalled()
  })

  it('不同产品各自分键，不会串图', async () => {
    vi.mocked(getProductProfileImages).mockResolvedValue(ready as never)
    const first = render(<Probe id="p3" />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('ready'))
    first.unmount()

    vi.mocked(getProductProfileImages).mockClear()
    render(<Probe id="p4" />)
    // p4 没有自己的缓存，必须老实请求。
    await waitFor(() => expect(getProductProfileImages).toHaveBeenCalledWith('p4'))
  })
})
