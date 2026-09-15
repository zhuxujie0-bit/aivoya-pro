// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import CampaignDetail from './CampaignDetail'

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'transition', 'whileInView', 'viewport', 'layout']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  }),
  useInView: () => false,
}))
vi.mock('recharts', () => ({
  Area: () => null, AreaChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CartesianGrid: () => null, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Tooltip: () => null, XAxis: () => null, YAxis: () => null,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const mocks = vi.hoisted(() => ({
  getCampaign: vi.fn(), approveCampaignReview: vi.fn(), startCampaign: vi.fn(),
  updateCampaignSteps: vi.fn(), updateCampaignStatus: vi.fn(), materializeCampaign: vi.fn(),
}))
vi.mock('@/lib/campaigns/client', () => mocks)

const campaign = {
  id: 'campaign-1', name: '德国客户触达', channel: 'email', status: 'draft', statusLabel: '草稿',
  audienceCount: 1, pendingReviewCount: 1, reached: 0, createdAt: '2026-09-08T00:00:00.000Z', startedAt: null,
  materialization: { status: 'ready' as const, errorCode: null, attempts: 1, updatedAt: '2026-09-08T00:01:00.000Z' },
  metrics: { sent: 0, openRate: null, replyRate: null, bounceRate: null, replied: 0, bounced: 0, unsubscribed: 0 },
}

beforeEach(() => {
  vi.stubGlobal('confirm', vi.fn(() => true))
  mocks.getCampaign.mockResolvedValue({
    ok: true, campaign,
    steps: [{ id: 'step-1', position: 0, dayOffset: 0, channel: 'email', subject: '供应稳定性', body: '正文内容' }],
    audience: [{ leadId: 'lead-1', company: 'Bayern GmbH', contactName: 'Ada', email: 'ada@example.com', stage: 'new' }],
    metrics: { ...campaign.metrics, opened: 0, audienceCount: 1 }, trend: [], execution: { executable: true, blockers: [] },
    reviews: [{ messageId: 'msg-1', campaignId: 'campaign-1', campaignName: '德国客户触达', leadCompany: 'Bayern GmbH', recipient: 'ada@example.com', channel: 'email', status: 'pending-approval', subject: '供应稳定性', body: '正文内容', submittedBy: 'zhibi', createdAt: '2026-09-08T00:00:00.000Z' }],
  })
  mocks.approveCampaignReview.mockResolvedValue({ ok: true, approved: true, sent: false })
  mocks.materializeCampaign.mockResolvedValue({ ok: true, created: 1, alreadyDone: 0, skipped: 0 })
  mocks.startCampaign.mockResolvedValue({ ok: true, campaign: { ...campaign, status: 'running', statusLabel: '进行中', pendingReviewCount: 0, startedAt: '2026-09-08T10:00:00.000Z' }, scheduled: 1, alreadyDone: 0 })
})

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('CampaignDetail review and explicit start', () => {
  it('shows the real review, keeps approval unsent, then requires a separate start click', async () => {
    render(<MemoryRouter initialEntries={['/campaigns/campaign-1']}><Routes><Route path="/campaigns/:id" element={<CampaignDetail />} /></Routes></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('ada@example.com · Email')).toBeTruthy())
    const start = screen.getByRole('button', { name: '启动并排程发送' }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    expect(screen.getAllByText('供应稳定性').length).toBeGreaterThan(0)
    expect(screen.getAllByText('正文内容').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: '批准内容' }))
    await waitFor(() => expect(screen.getByText('已批准，尚未发送')).toBeTruthy())
    expect(mocks.startCampaign).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: '启动并排程发送' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '启动并排程发送' }))
    await waitFor(() => expect(mocks.startCampaign).toHaveBeenCalledWith('campaign-1'))
  })

  it('keeps the CX102 unsupported-channel blocker and channel editing behavior', async () => {
    const pausedCampaign = { ...campaign, status: 'paused', statusLabel: '已暂停' }
    const steps = [
      { id: 'step-1', position: 0, dayOffset: 0, channel: 'email', subject: 'Hello', body: 'Email body' },
      { id: 'step-2', position: 1, dayOffset: 3, channel: 'linkedin', subject: '', body: 'Connect note' },
    ]
    mocks.getCampaign.mockResolvedValue({
      ok: true, campaign: pausedCampaign, steps, audience: [],
      metrics: { ...campaign.metrics, opened: 0, audienceCount: 1 }, trend: [], reviews: [],
      execution: { executable: false, blockers: [{ code: 'unsupported_step_channel', channels: ['linkedin'], stepIds: ['step-2'], message: '当前 Campaign 执行器仅支持 Email；LinkedIn 节点不会执行。' }] },
    })
    mocks.updateCampaignSteps.mockImplementation(async (_id: string, nextSteps: typeof steps) => ({
      ok: true, campaign: pausedCampaign, steps: nextSteps, audience: [],
      metrics: { ...campaign.metrics, opened: 0, audienceCount: 1 }, trend: [],
      execution: { executable: false, blockers: [] },
    }))
    render(<MemoryRouter initialEntries={['/campaigns/campaign-1']}><Routes><Route path="/campaigns/:id" element={<CampaignDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('当前 Campaign 执行器仅支持 Email；LinkedIn 节点不会执行。')).toBeTruthy()
    expect((screen.getByRole('button', { name: '恢复开发任务' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    fireEvent.click(screen.getAllByTitle('切换为WhatsApp')[1]!)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.updateCampaignSteps).toHaveBeenCalledOnce())
    expect(mocks.updateCampaignSteps.mock.calls[0]![1][1]).toMatchObject({ id: 'step-2', channel: 'whatsapp' })
  })

  it('shows a persisted materialization failure after refresh and retries without starting or sending', async () => {
    const failedCampaign = { ...campaign, materialization: { status: 'failed' as const, errorCode: 'materialization_failed', attempts: 1, updatedAt: '2026-09-08T00:01:00.000Z' } }
    const readyCampaign = { ...campaign, materialization: { status: 'ready' as const, errorCode: null, attempts: 2, updatedAt: '2026-09-08T00:02:00.000Z' } }
    const baseResponse = {
      ok: true, steps: [], audience: [{ leadId: 'lead-1', company: 'Bayern GmbH', contactName: 'Ada', email: 'ada@example.com', stage: 'new' }],
      metrics: { ...campaign.metrics, opened: 0, audienceCount: 1 }, trend: [], execution: { executable: true, blockers: [] }, reviews: [], sender: null,
    }
    mocks.getCampaign.mockResolvedValueOnce({ ...baseResponse, campaign: failedCampaign }).mockResolvedValueOnce({ ...baseResponse, campaign: readyCampaign })
    render(<MemoryRouter initialEntries={['/campaigns/campaign-1']}><Routes><Route path="/campaigns/:id" element={<CampaignDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('待审核内容生成失败')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试生成待审核内容' }))
    await waitFor(() => expect(mocks.materializeCampaign).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText('待审核内容生成失败')).toBeNull())
    expect(mocks.startCampaign).not.toHaveBeenCalled()
  })
})
