// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TaskLog } from './TaskLog'
import type { GrowthRunTaskItem } from './TaskLog'

afterEach(() => {
  cleanup()
})

const RUN: GrowthRunTaskItem = {
  id: 'run-1:zhibi',
  agentKey: 'zhibi',
  status: 'done',
  summary: '生成 WhatsApp 西语开场白 ×6',
  startedAt: '2026-09-03T10:00:00.000Z',
  finishedAt: '2026-09-03T10:00:05.000Z',
}

describe('TaskLog', () => {
  it('shows a real empty state when the backend has no AgentRun records — no simulated feed insertion', () => {
    render(<TaskLog items={[]} loading={false} error={false} stale={false} onGoReview={() => {}} />)

    expect(screen.getByText('当前暂无 Agent 运行记录')).toBeTruthy()
  })

  it('renders real recent runs and marks stale data instead of silently reusing fixtures', () => {
    render(<TaskLog items={[RUN]} loading={false} error onGoReview={() => {}} stale />)

    expect(screen.getByText('生成 WhatsApp 西语开场白 ×6')).toBeTruthy()
    expect(screen.getByText('数据可能非最新')).toBeTruthy()
  })

  it('shows a loading state while the first poll has not returned yet', () => {
    render(<TaskLog items={[]} loading error={false} stale={false} onGoReview={() => {}} />)

    expect(screen.getByText('正在加载任务流…')).toBeTruthy()
  })

  it('shows a load-failure state when polling fails before any data was ever received', () => {
    const onGoReview = vi.fn()
    render(<TaskLog items={[]} loading={false} error stale={false} onGoReview={onGoReview} />)

    expect(screen.getByText('任务流数据加载失败，请稍后重试')).toBeTruthy()
  })
})
