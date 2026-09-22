// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCachedResource } from './use-cached-resource'
import { invalidateResourceCache } from './resource-cache'

function Probe({ cacheKey, load }: { cacheKey: string, load: () => Promise<string> }) {
  const { data, loading } = useCachedResource(cacheKey, load)
  return <div data-testid="out">{loading ? 'loading' : (data ?? 'empty')}</div>
}

beforeEach(() => { invalidateResourceCache() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('跨路由存活的资源缓存', () => {
  it('第一次挂载要取数；卸载后再挂载立即出内容，不再闪骨架屏', async () => {
    const load = vi.fn(async () => 'first')

    const first = render(<Probe cacheKey="k" load={load} />)
    // 没有缓存时如实显示加载中。
    expect(screen.getByTestId('out').textContent).toBe('loading')
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('first'))
    first.unmount()

    // 模拟"切走再切回来"：组件被卸载过，但缓存活在模块作用域里。
    render(<Probe cacheKey="k" load={load} />)
    // 关键断言：首帧就是数据，不是 loading——这正是铭哥反馈的
    // "即使它加载后再切回来，也需要重新加载"。
    expect(screen.getByTestId('out').textContent).toBe('first')
  })

  it('缓存仍新鲜时不再打扰后端', async () => {
    const load = vi.fn(async () => 'value')

    const first = render(<Probe cacheKey="k" load={load} />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('value'))
    first.unmount()
    render(<Probe cacheKey="k" load={load} />)

    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('value'))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('不同的 key 互不串数据', async () => {
    const load = vi.fn(async () => 'a-value')
    const other = vi.fn(async () => 'b-value')

    render(<Probe cacheKey="a" load={load} />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a-value'))
    cleanup()

    render(<Probe cacheKey="b" load={other} />)
    // b 没有自己的缓存，必须老老实实加载，不能拿 a 的。
    expect(screen.getByTestId('out').textContent).toBe('loading')
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('b-value'))
  })

  it('已有缓存时后台刷新失败不把页面翻成错误态', async () => {
    const load = vi.fn(async () => 'good')
    const first = render(<Probe cacheKey="k" load={load} />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('good'))
    first.unmount()

    // 让缓存过期，强制触发一次后台刷新，并让它失败。
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000)
    const failing = vi.fn(async () => { throw new Error('offline') })
    render(<Probe cacheKey="k" load={failing} />)

    await waitFor(() => expect(failing).toHaveBeenCalled())
    // 旧数据仍然比一屏报错有用。
    expect(screen.getByTestId('out').textContent).toBe('good')
  })

  it('清空缓存后不会把上一个账号的数据显示给下一个', async () => {
    const load = vi.fn(async () => 'tenant-a-data')
    const first = render(<Probe cacheKey="k" load={load} />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('tenant-a-data'))
    first.unmount()

    // 登出时必须做这件事，否则换账号登录会有一瞬间展示上一个租户的数据。
    invalidateResourceCache()

    const next = vi.fn(async () => 'tenant-b-data')
    render(<Probe cacheKey="k" load={next} />)
    expect(screen.getByTestId('out').textContent).toBe('loading')
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('tenant-b-data'))
  })
})
