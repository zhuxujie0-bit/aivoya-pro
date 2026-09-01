import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BoardState } from './board-state'

const { useBoardState } = vi.hoisted(() => ({ useBoardState: vi.fn() }))

vi.mock('./board-state', () => ({ useBoardState }))

import { BoardRenderer } from './main'

const emptyBoardState = {
  runtime: {
    schemaVersion: 2,
    updatedAt: '2026-09-01T00:00:00.000Z',
    browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
    account: null,
    job: { status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0, currentName: null, currentAction: '等待开始' },
    currentRecord: null,
    recentResults: [],
  },
} as unknown as BoardState

describe('production renderer entry', () => {
  beforeEach(() => useBoardState.mockReturnValue({ state: null, connection: 'connecting' }))
  afterEach(() => cleanup())

  it('没有 runtime 时只显示诚实连接状态', () => {
    render(<BoardRenderer />)
    expect(screen.getByText('正在连接本地状态')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'AI 实时采集' })).toBeNull()
  })

  it('拿到真实或空 runtime 后挂载主 UI，而不是技术占位', () => {
    useBoardState.mockReturnValue({ state: emptyBoardState, connection: 'connected' })
    render(<BoardRenderer />)
    expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeTruthy()
  })
})

it('Vitest transforms TSX renderer suites', () => {
  const element = <main aria-live="polite">renderer</main>

  expect(element.type).toBe('main')
})
