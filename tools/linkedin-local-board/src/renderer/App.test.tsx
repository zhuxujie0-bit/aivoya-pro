import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BoardState } from './board-state'
import { App } from './App'

const emptyBoardState = {
  runtime: {
    schemaVersion: 2,
    updatedAt: '2026-09-01T00:00:00.000Z',
    browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [],
  },
} as unknown as BoardState

describe('LinkedIn collector App', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '#collector')
  })

  afterEach(() => {
    cleanup()
    window.history.replaceState({}, '', '')
  })

  it('领英默认进入实时采集并可往返采集结果', async () => {
    const user = userEvent.setup()
    render(<App initialState={emptyBoardState} />)

    expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '领英获客' })).toBeNull()
    expect(screen.getByLabelText('可见 LinkedIn 浏览器')).toBeTruthy()
    expect(screen.getByRole('button', { name: '找客户' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '线索池' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '领英' })).toHaveProperty('disabled', false)
    expect(screen.getAllByTitle('集成后开放')).toHaveLength(6)
    expect(screen.getByRole('status').textContent).toContain('0/0 位')
    expect(screen.getByRole('contentinfo').textContent).toContain('位候选联系人')
    expect(screen.getByRole('contentinfo').textContent).not.toMatch(/候选企业|家/u)
    expect(screen.queryByRole('tablist', { name: '浏览器标签' })).toBeNull()

    await user.click(screen.getByRole('button', { name: '采集结果' }))
    expect(screen.getByRole('heading', { name: '领英获客' })).toBeTruthy()
    expect(window.location.hash).toBe('#results')
    expect(screen.queryByLabelText('可见 LinkedIn 浏览器')).toBeNull()

    await user.click(screen.getByRole('button', { name: '返回采集' }))
    expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeTruthy()
    expect(window.location.hash).toBe('#collector')
  })

  it('空 hash 和未知 hash 挂载时都归一为 collector', () => {
    window.history.replaceState({}, '', '')
    render(<App initialState={emptyBoardState} />)
    expect(window.location.hash).toBe('#collector')
    cleanup()

    window.history.replaceState({}, '', '#unsupported')
    render(<App initialState={emptyBoardState} />)
    expect(window.location.hash).toBe('#collector')
  })

  it('未知 hash 一律回到 collector，并响应 hashchange', () => {
    window.history.replaceState({}, '', '#unknown')
    render(<App initialState={emptyBoardState} />)
    expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeTruthy()

    window.history.pushState({}, '', '#results')
    fireEvent(window, new HashChangeEvent('hashchange'))
    expect(screen.getByRole('heading', { name: '领英获客' })).toBeTruthy()

    window.history.pushState({}, '', '#not-supported')
    fireEvent(window, new HashChangeEvent('hashchange'))
    expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeTruthy()
  })

  it('点击进入结果后，浏览器后退和前进使用真实 history 恢复视图', async () => {
    const user = userEvent.setup()
    render(<App initialState={emptyBoardState} />)

    await user.click(screen.getByRole('button', { name: '采集结果' }))
    expect(window.location.hash).toBe('#results')
    expect(screen.getByRole('heading', { name: '领英获客' })).toBeTruthy()

    window.history.back()
    await screen.findByRole('heading', { name: 'AI 实时采集' })
    expect(window.location.hash).toBe('#collector')

    window.history.forward()
    await screen.findByRole('heading', { name: '领英获客' })
    expect(window.location.hash).toBe('#results')
  })

  it('空状态不出现模拟人物、证据或虚假连接状态', async () => {
    const user = userEvent.setup()
    render(<App initialState={emptyBoardState} />)
    expect(screen.getByText('尚未登录')).toBeTruthy()
    expect(screen.getByText('请在右侧登录 LinkedIn')).toBeTruthy()
    expect(screen.getByText('完成采集后，结果会显示在这里。')).toBeTruthy()
    expect(screen.queryByText(/已连接|mock|模拟/u)).toBeNull()

    await user.click(screen.getByRole('button', { name: '采集结果' }))
    expect(screen.getByRole('button', { name: '开始搜索' })).toHaveProperty('disabled', true)
    expect(screen.queryByRole('button', { name: '汇入线索池' })).toBeNull()
    expect(screen.getByText('输入关键词，搜索领英上的潜在客户')).toBeTruthy()
    expect(screen.getByText('AI 控制器接入后，采集到的联系人会显示在这里，并可继续汇入线索池。')).toBeTruthy()
  })

  it('工作台显示真实采集表单和控制意图，右侧不渲染伪浏览器地址栏', () => {
    render(<App initialState={emptyBoardState} />)

    expect(screen.getByRole('heading', { name: '领英采集工作台' })).toBeTruthy()
    expect(screen.getByLabelText('关键词')).toBeTruthy()
    expect(screen.getByLabelText('职位')).toBeTruthy()
    expect(screen.getByLabelText('地区')).toBeTruthy()
    expect((screen.getByLabelText('目标数量') as HTMLSelectElement).value).toBe('5')
    expect(screen.getByRole('button', { name: '开始采集' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '暂停并接管' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '从当前人物重新执行' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '结束任务' })).toBeTruthy()
    expect(screen.queryByRole('tablist', { name: '浏览器标签' })).toBeNull()
    expect(screen.queryByLabelText('地址栏')).toBeNull()
    expect(screen.getByText(/仅桌面应用可执行采集/u)).toBeTruthy()
  })

  it('登录验证可进入专注视图，并提供退出入口', async () => {
    const user = userEvent.setup()
    render(<App initialState={emptyBoardState} />)
    await user.click(screen.getByRole('button', { name: '专注登录/验证' }))
    expect(window.location.hash).toBe('#login')
    expect(screen.getByRole('button', { name: '退出专注' })).toBeTruthy()
    expect(screen.getByText('请在右侧完成登录或验证')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '退出专注' }))
    expect(window.location.hash).toBe('#collector')
  })

  it('结果页只映射真实记录，缺失字段显示破折号且操作始终禁用', async () => {
    const user = userEvent.setup()
    const stateWithResult = {
      runtime: {
        ...emptyBoardState.runtime,
        recentResults: [{
          recordId: 'record-1', fullName: '真实联系人', title: '采购经理', companyName: '真实公司',
          linkedinUrl: 'https://www.linkedin.com/in/real', sourceUrl: 'https://www.linkedin.com/in/real',
          collectedAt: '2026-09-01T00:00:00.000Z', status: '已获取',
        }],
      },
    } as unknown as BoardState
    render(<App initialState={stateWithResult} />)
    await user.click(screen.getByRole('button', { name: '采集结果' }))

    const placeholders = Array.from(document.querySelectorAll<HTMLInputElement>('.li-input')).map((input) => input.placeholder).join(' ')
    expect(placeholders).not.toMatch(/CEO|manager|Germany|DE/u)
    expect(screen.getByText('真实联系人')).toBeTruthy()
    expect(screen.getByText('采购经理')).toBeTruthy()
    expect(screen.getByText('真实公司')).toBeTruthy()
    expect(screen.getAllByText('—')).toHaveLength(2)
    expect(screen.getByRole('button', { name: '开始搜索' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '汇入线索池' })).toHaveProperty('disabled', true)
  })

  it('真实账号头像只从本地头像接口加载，并显示观察时间', () => {
    const observedAt = '2026-09-01T13:45:00+08:00'
    const accountState = {
      runtime: {
        ...emptyBoardState.runtime,
        browser: { ...emptyBoardState.runtime.browser, status: '已登录' },
        account: {
          publicId: 'public-1', fullName: '真实登录者', headline: '采购负责人', title: '采购负责人',
          companyName: '真实公司', location: '宁波', profileUrl: 'https://www.linkedin.com/in/real',
          sourceUrl: 'https://www.linkedin.com/in/real', observedAt, avatarAvailable: false,
          avatarContentType: null,
        },
      },
    } as unknown as BoardState
    render(<App initialState={accountState} />)
    expect(screen.queryByRole('img', { name: '当前登录账号头像' })).toBeNull()

    cleanup()
    const stateWithAvatar = {
      runtime: { ...accountState.runtime, account: { ...accountState.runtime.account, avatarAvailable: true, avatarContentType: 'image/jpeg' } },
    } as unknown as BoardState
    render(<App initialState={stateWithAvatar} />)
    const avatar = screen.getByRole('img', { name: '当前登录账号头像' })
    expect(avatar.getAttribute('src')).toBe(`/api/account/avatar?v=${encodeURIComponent(observedAt)}`)
    expect(avatar.getAttribute('src')).not.toMatch(/https?:|licdn/u)
    const time = screen.getByText('观察于 09/01 13:45')
    expect(time.getAttribute('datetime')).toBe(observedAt)

    cleanup()
    const stateWithoutObservation = {
      runtime: { ...accountState.runtime, account: { ...accountState.runtime.account, observedAt: null, avatarAvailable: true } },
    } as unknown as BoardState
    render(<App initialState={stateWithoutObservation} />)
    expect(screen.queryByRole('img', { name: '当前登录账号头像' })).toBeNull()
  })

  it('系统浏览器未登录时保持左侧尺寸并切换为登录助手', async () => {
    const user = userEvent.setup()
    const beginLogin = vi.fn().mockResolvedValue({ status: 'PAIRING' })
    Object.assign(window, { aivoyaLinkedInBrowserBridge: { beginLogin, focusBrowser: vi.fn() } })
    const bridgeState = {
      runtime: {
        schemaVersion: 3, updatedAt: '2026-09-02T09:00:00.000Z', executionMode: 'BROWSER_BRIDGE',
        browser: { status: '等待登录', currentUrl: null, needsHuman: false }, account: null,
        browserBridge: { status: 'UNPAIRED', paired: false, profileUrl: null, observedAt: null, pairingExpiresAt: null },
        taskId: null, status: 'IDLE', controlOwner: 'HUMAN', epoch: 0, phase: 'SEARCH', currentOperatorLabel: '等待下一步',
        counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 }, currentContact: null, currentRecord: null, currentEvidence: [], recentResults: [], blockedReason: null, safeNextStep: 'START', controlAvailability: { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false }, warnings: [],
      },
    } as unknown as BoardState
    const { rerender } = render(<App initialState={bridgeState} />)
    expect(screen.getByRole('heading', { name: '连接系统浏览器' })).toBeTruthy()
    expect(screen.queryByRole('form', { name: '采集条件' })).toBeNull()
    expect(screen.getByLabelText('采集任务面板').className).toContain('guided-panel')
    await user.click(screen.getByRole('button', { name: '在 Edge 登录 LinkedIn' }))
    expect(beginLogin).toHaveBeenCalledTimes(1)
    rerender(<App initialState={{ runtime: { ...bridgeState.runtime, browser: { status: '已登录', currentUrl: 'https://www.linkedin.com/in/real-user/', needsHuman: false }, browserBridge: { status: 'AUTHENTICATED', paired: true, profileUrl: 'https://www.linkedin.com/in/real-user/', observedAt: '2026-09-02T09:00:00.000Z', pairingExpiresAt: null } } } as unknown as BoardState} />)
    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
    delete (window as Window & { aivoyaLinkedInBrowserBridge?: unknown }).aivoyaLinkedInBrowserBridge
  })

  it('系统浏览器登录成功后恢复现有采集工作台', () => {
    const authenticated = {
      runtime: {
        schemaVersion: 3, updatedAt: '2026-09-02T09:00:00.000Z', executionMode: 'BROWSER_BRIDGE',
        browser: { status: '已登录', currentUrl: 'https://www.linkedin.com/in/real-user/', needsHuman: false }, account: null,
        browserBridge: { status: 'AUTHENTICATED', paired: true, profileUrl: 'https://www.linkedin.com/in/real-user/', observedAt: '2026-09-02T09:00:00.000Z', pairingExpiresAt: null },
        taskId: null, status: 'IDLE', controlOwner: 'HUMAN', epoch: 0, phase: 'SEARCH', currentOperatorLabel: '等待下一步',
        counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 }, currentContact: null, currentRecord: null, currentEvidence: [], recentResults: [], blockedReason: null, safeNextStep: 'START', controlAvailability: { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false }, warnings: [],
      },
    } as unknown as BoardState
    render(<App initialState={authenticated} />)
    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '连接系统浏览器' })).toBeNull()
    expect(screen.getByText('正在读取账号资料')).toBeTruthy()
  })
})
