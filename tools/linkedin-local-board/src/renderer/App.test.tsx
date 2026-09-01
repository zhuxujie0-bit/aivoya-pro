import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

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

    await user.click(screen.getByRole('button', { name: '采集结果' }))
    expect(screen.getByRole('heading', { name: '领英获客' })).toBeTruthy()
    expect(window.location.hash).toBe('#results')
    expect(screen.queryByLabelText('可见 LinkedIn 浏览器')).toBeNull()

    await user.click(screen.getByRole('button', { name: '返回采集' }))
    expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeTruthy()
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
  })
})
