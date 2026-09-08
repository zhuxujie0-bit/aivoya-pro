// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'

import CampaignDetail from './CampaignDetail'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  return {
    motion: new Proxy({}, {
      get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
        for (const key of ['initial', 'animate', 'transition', 'whileInView', 'viewport']) delete props[key]
        return React.createElement(String(tag), props, children as React.ReactNode)
      },
    }),
    useInView: () => false,
  }
})

vi.mock('recharts', () => ({
  Area: () => null,
  AreaChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CartesianGrid: () => null,
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}))

const campaignClientMocks = vi.hoisted(() => ({
  getCampaign: vi.fn(),
  updateCampaignStatus: vi.fn(),
  updateCampaignSteps: vi.fn(),
}))

vi.mock('@/lib/campaigns/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/campaigns/client')>(),
  ...campaignClientMocks,
}))

const campaign = {
  id: 'campaign-1',
  name: '多渠道活动',
  channel: 'email',
  status: 'paused' as const,
  statusLabel: '已暂停',
  audienceCount: 1,
  reached: 0,
  metrics: { sent: 0, openRate: null, replyRate: null, bounceRate: null, replied: 0, bounced: 0, unsubscribed: 0 },
  createdAt: '2026-09-08T00:00:00.000Z',
}

const steps = [
  { id: 'step-1', position: 0, dayOffset: 0, channel: 'email', subject: 'Hello', body: 'Email body' },
  { id: 'step-2', position: 1, dayOffset: 3, channel: 'linkedin', subject: '', body: 'Connect note' },
]

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CampaignDetail step channel contract', () => {
  it('shows the unsupported transport blocker, disables resume, and saves rhythm channel edits', async () => {
    campaignClientMocks.getCampaign.mockResolvedValue({
      ok: true,
      campaign,
      steps,
      audience: [],
      metrics: { ...campaign.metrics, opened: 0, audienceCount: 1 },
      trend: [],
      execution: {
        executable: false,
        blockers: [{
          code: 'unsupported_step_channel',
          channels: ['linkedin'],
          stepIds: ['step-2'],
          message: '当前 Campaign 执行器仅支持 Email；LinkedIn 节点不会执行。',
        }],
      },
    })
    campaignClientMocks.updateCampaignSteps.mockImplementation(async (_id: string, nextSteps: typeof steps) => ({
      ok: true,
      campaign,
      steps: nextSteps,
      audience: [],
      metrics: { ...campaign.metrics, opened: 0, audienceCount: 1 },
      trend: [],
      execution: { executable: false, blockers: [] },
    }))

    render(
      <MemoryRouter initialEntries={['/campaigns/campaign-1']}>
        <Routes>
          <Route path="/campaigns/:id" element={<CampaignDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('当前 Campaign 执行器仅支持 Email；LinkedIn 节点不会执行。')).toBeTruthy()
    expect((screen.getByRole('button', { name: '恢复活动' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    const whatsappButtons = screen.getAllByTitle('切换为WhatsApp')
    fireEvent.click(whatsappButtons[1]!)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(campaignClientMocks.updateCampaignSteps).toHaveBeenCalledTimes(1))
    expect(campaignClientMocks.updateCampaignSteps.mock.calls[0]![1][1]).toMatchObject({
      id: 'step-2',
      channel: 'whatsapp',
    })
  })
})
