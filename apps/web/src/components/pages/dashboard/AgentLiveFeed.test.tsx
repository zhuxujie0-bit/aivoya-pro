// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { AgentLiveFeed } from './AgentLiveFeed'
import type { AgentRecentRunItem } from '@/components/pages/agents/agent-run-helpers'

afterEach(() => cleanup())

const RUN: AgentRecentRunItem = {
  id: '10000000-0000-4000-8000-000000000001',
  kind: 'zhibi',
  status: 'SUCCEEDED',
  createdAt: '2026-09-05T10:00:00.000Z',
  updatedAt: '2026-09-05T10:00:05.000Z',
  summary: '真实运行摘要',
}

describe('AgentLiveFeed', () => {
  it('shows only polled Agent runs and an empty state when there are none', () => {
    render(<MemoryRouter><AgentLiveFeed items={[]} loading={false} error={false} /></MemoryRouter>)

    expect(screen.getByText('暂无近期 Agent 运行记录')).toBeTruthy()
    expect(screen.queryByText('触达执行 Agent 已向 32 位德国客户发送第 1 封 Email（活动：德国座椅系统 Q1）')).toBeNull()
  })

  it('renders the real run summary and status', () => {
    render(<MemoryRouter><AgentLiveFeed items={[RUN]} loading={false} error={false} /></MemoryRouter>)

    expect(screen.getByText('真实运行摘要')).toBeTruthy()
    expect(screen.getByText('成功')).toBeTruthy()
  })
})
