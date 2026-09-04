// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { AutomationBar } from './AutomationBar.js'

afterEach(cleanup)

describe('AutomationBar background enrichment state', () => {
  it('describes hidden enrichment honestly and makes cancellation optimistic as cancelled', async () => {
    const cancel = vi.fn()
    const onStatus = vi.fn()
    const bridge = { browser: { cancel } } as unknown as AivoyaDesktopBridge
    render(<AutomationBar bridge={bridge} status="running" onStatus={onStatus} collected={1} target={2} progressLabel="已提取" taskId="10000000-0000-4000-8000-000000000001" />)

    expect(screen.getByText(/后台正在访问官网/)).toBeTruthy()
    expect(screen.getByText(/右侧仍保留可见搜索页/)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: '取消' }))
    expect(cancel).toHaveBeenCalledWith({ taskId: '10000000-0000-4000-8000-000000000001' })
    expect(onStatus).toHaveBeenCalledWith('cancelled')
  })
})

describe('AutomationBar failure state', () => {
  it('shows ERR_FAILED as a real error instead of a completed zero-result task', () => {
    const bridge = { browser: {} } as unknown as AivoyaDesktopBridge
    render(<AutomationBar
      bridge={bridge}
      status="failed"
      onStatus={() => undefined}
      collected={0}
      target={20}
      reason="NAVIGATION_FAILED after 3 attempts: ERR_FAILED (-2) loading Google"
    />)

    expect(screen.getByRole('alert').textContent).toMatch(/Google 页面加载失败/u)
    expect(screen.queryByText(/采集已结束/u)).toBeNull()
    expect(screen.queryByRole('button', { name: /暂停|继续/u })).toBeNull()
  })

  it('keeps a completed task visually separate from failure', () => {
    const bridge = { browser: {} } as unknown as AivoyaDesktopBridge
    render(<AutomationBar bridge={bridge} status="completed" onStatus={() => undefined} collected={4} target={4} />)

    expect(screen.getByText(/采集已结束，共 4 家/u)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('AutomationBar control failures', () => {
  // 这些按钮此前是 `void bridge.browser.pause(control); onStatus('paused')`：
  // 主进程拒绝（计划已经换掉时抛 COLLECTION_PLAN_STALE）被 void 吞掉，
  // 而界面照样翻成「已暂停」，2 秒后轮询再翻回来——用户看到的就是「点了没反应」。
  it('does not fake a paused state when the main process rejects the command', async () => {
    const pause = vi.fn(() => Promise.reject(new Error('COLLECTION_PLAN_STALE')))
    const onStatus = vi.fn()
    const onControlError = vi.fn()
    const bridge = { browser: { pause } } as unknown as AivoyaDesktopBridge
    render(<AutomationBar bridge={bridge} status="running" onStatus={onStatus} collected={1} target={2}
      taskId="10000000-0000-4000-8000-000000000001" onControlError={onControlError} />)

    await userEvent.setup().click(screen.getByRole('button', { name: '暂停' }))
    await vi.waitFor(() => expect(onControlError).toHaveBeenCalled())
    expect(onStatus).not.toHaveBeenCalled()
    expect(onControlError.mock.calls[0]?.[0]).toContain('不是当前正在采集的任务')
  })

  it('reports a generic failure for any other rejection', async () => {
    const cancel = vi.fn(() => Promise.reject(new Error('BOOM')))
    const onStatus = vi.fn()
    const onControlError = vi.fn()
    const bridge = { browser: { cancel } } as unknown as AivoyaDesktopBridge
    render(<AutomationBar bridge={bridge} status="running" onStatus={onStatus} collected={1} target={2}
      taskId="10000000-0000-4000-8000-000000000001" onControlError={onControlError} />)

    await userEvent.setup().click(screen.getByRole('button', { name: '取消' }))
    await vi.waitFor(() => expect(onControlError).toHaveBeenCalledWith('操作没有生效，请重试。'))
    expect(onStatus).not.toHaveBeenCalled()
  })

  // 面板显示的计划不是编排器当前活动的那个时，以前状态会落到硬编码为 'running'
  // 的乐观值上，画出一条注定点不动的「采集中」控制条。
  it('shows an inactive bar instead of dead running controls', () => {
    const bridge = { browser: {} } as unknown as AivoyaDesktopBridge
    render(<AutomationBar bridge={bridge} status="inactive" onStatus={() => undefined} />)

    expect(screen.getByText(/这个任务当前不在采集中/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '暂停' })).toBeNull()
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull()
  })
})
