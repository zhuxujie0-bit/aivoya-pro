// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { CreateCampaignWizard } from './CreateCampaignWizard'
import type { AudienceLead } from './useAudienceLeads'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_t, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const k of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport', 'layout', 'layoutId']) delete props[k]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { AnimatePresence: ({ children }: { children: React.ReactNode }) => children, motion: Motion, useInView: () => false }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}))

const campaignClientMocks = vi.hoisted(() => ({
  createCampaign: vi.fn(),
  materializeCampaign: vi.fn(),
}))

vi.mock('@/lib/campaigns/client', () => campaignClientMocks)

const contentClientMocks = vi.hoisted(() => ({
  generateCampaignContent: vi.fn(),
}))

vi.mock('@/lib/campaigns/content-client', () => contentClientMocks)

vi.mock('@/lib/products/client', () => ({
  listProducts: vi.fn(async () => ({
    items: [{
      id: '11111111-1111-4111-8111-111111111111', name: '库中产品', description: '', status: 'ACTIVE',
      knowledgePointCount: 1, sourceFileCount: 1, version: 1,
      createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
    }],
    nextCursor: null,
  })),
}))

const poolLeads = [
  {
    id: 'lead-verified-1',
    company: { name: 'Verified Tire Co', country: 'United States' },
    contact: { fullName: 'Ann Lee', title: 'Buyer' },
    scores: { priority: 66 },
    verificationStatus: 'verified',
  },
  {
    id: 'lead-unverified-1',
    company: { name: 'Unverified Auto LLC', country: 'United States' },
    contact: { fullName: '', title: '' },
    scores: { priority: 40 },
    verificationStatus: 'risky',
  },
]

vi.mock('@/lib/search-leads/client', () => ({
  listTask3Leads: vi.fn(async () => ({ ok: true, leads: poolLeads })),
}))

const noop = () => {}

const generatedContent = {
  ok: true as const,
  language: 'en',
  subject: 'A useful subject',
  body: 'A useful message body.',
}

async function selectVerifiedLead() {
  await waitFor(() => expect(screen.getByText('Verified Tire Co')).toBeTruthy())
  const row = screen.getByText('Verified Tire Co').closest('label')
  expect(row).toBeTruthy()
  fireEvent.click(row!.querySelector('input[type="checkbox"]') as HTMLInputElement)
}

async function reachContentStep() {
  await selectVerifiedLead()
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  // 客户开发 V1 是纯 Email：内容步不再有渠道选择器，用「生成」按钮作为落点。
  await waitFor(() => expect(screen.getByRole('button', { name: '生成渠道原生内容' })).toBeTruthy())
}

// 节奏步是最后一步（授权步已移除）：生成内容后进入，底部即为「创建开发任务」。
async function reachRhythmStep() {
  await reachContentStep()
  fireEvent.click(screen.getByRole('button', { name: '生成渠道原生内容' }))
  await waitFor(() => expect(screen.getAllByText(/已生成预览/)).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  await waitFor(() => expect(screen.getByText(/触达节点编排/)).toBeTruthy())
}

beforeEach(() => {
  contentClientMocks.generateCampaignContent.mockResolvedValue(generatedContent)
  campaignClientMocks.createCampaign.mockResolvedValue({ ok: false, error: { message: 'unexpected create' } })
  campaignClientMocks.materializeCampaign.mockResolvedValue({ ok: true, created: 1, alreadyDone: 0, skipped: 0 })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CreateCampaignWizard 受众步骤', () => {
  it('「仅邮箱已验证」筛选只保留 verified 线索', async () => {
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await waitFor(() => expect(screen.getByText('Verified Tire Co')).toBeTruthy())
    expect(screen.getByText('Unverified Auto LLC')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /仅邮箱已验证/ }))
    await waitFor(() => expect(screen.queryByText('Unverified Auto LLC')).toBeNull())
    expect(screen.getByText('Verified Tire Co')).toBeTruthy()
    // 计数显示的是已验证行数
    expect(screen.getByRole('button', { name: /仅邮箱已验证 \(1\)/ })).toBeTruthy()
  })

  it('preselectLeads 不在加载窗口内也会合并显示并预勾选', async () => {
    const preselect: AudienceLead[] = [{
      id: 'lead-outside-window',
      company: 'Window Outsider GmbH',
      contactName: 'Max Muster',
      contactTitle: 'CEO',
      country: '德国',
      website: '',
      priority: 80,
      verified: true,
    }]
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} preselectLeads={preselect} />)

    await waitFor(() => expect(screen.getByText('Window Outsider GmbH')).toBeTruthy())
    const row = screen.getByText('Window Outsider GmbH').closest('label')
    expect(row).toBeTruthy()
    const checkbox = row!.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    // 已选预览计数 = 1（仅预选线索）
    expect(screen.getByText(/共 1 家/)).toBeTruthy()
  })

  it('未选择客户时不能进入内容步骤，并明确提示选择客户', async () => {
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await waitFor(() => expect(screen.getByText('Verified Tire Co')).toBeTruthy())

    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('请至少选择 1 家目标客户后继续。')).toBeTruthy()
  })

  it('清空已选择客户后立即恢复为不可继续', async () => {
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await selectVerifiedLead()
    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '清空' }))

    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('CreateCampaignWizard 内容与提交准入', () => {
  it('节奏步提供已接线的发送节奏设置，且不提供授权控件', async () => {
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await reachRhythmStep()

    /*
     * 这条断言原本写的是「每日上限 / 时区优化都不该出现」，因为当时它们是没接后端的摆设。
     * PR #2 (campaign pacing) 把它们接通了：createCampaign 带上 dailyLimit / minDelayMinutes /
     * timezone，服务端 campaign-api 做范围校验，Campaign.dailyLimit 与 minDelayMinutes 落库，
     * 另有 updateCampaignPacing 可改已建活动。前提没了，断言跟着反过来。
     */
    expect(screen.getByLabelText('每日发送上限')).toBeTruthy()
    expect(screen.getByText('时区智能优化')).toBeTruthy()
    expect(screen.getByText('发送速率与频次沿用系统设置中已连接发件账号的限制。')).toBeTruthy()
    expect(screen.getByText('另存为触达模板')).toBeTruthy()

    // 授权步已由 f5a12008（email-only, no approval step）移除，这两条守卫原样保留。
    expect(screen.queryByText('授权范围')).toBeNull()
    expect(screen.queryByText(/等待人工授权/)).toBeNull()
  })

  it('内容未成功生成所有预览时不能进入节奏步骤', async () => {
    contentClientMocks.generateCampaignContent.mockResolvedValue({
      ok: false,
      error: { category: 'provider_error', message: 'generation failed', retryable: true },
    })
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await reachContentStep()

    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '生成渠道原生内容' }))
    // 纯 Email：只生成一次。
    await waitFor(() => expect(contentClientMocks.generateCampaignContent).toHaveBeenCalledTimes(1))

    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('请先成功生成所有已选渠道的内容。')).toBeTruthy()
  })

  it('返回修改受众后旧预览失效，重新选择也必须重新生成', async () => {
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await reachContentStep()
    fireEvent.click(screen.getByRole('button', { name: '生成渠道原生内容' }))
    await waitFor(() => expect(screen.getAllByText(/已生成预览/)).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: '上一步' }))
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    await selectVerifiedLead()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    await waitFor(() => expect(screen.getByText('请先成功生成所有已选渠道的内容。')).toBeTruthy())
    expect(screen.queryByText(/已生成预览/)).toBeNull()
    expect((screen.getByRole('button', { name: '下一步' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('提交时任一节奏节点生成失败会保留全部节点并拒绝创建活动', async () => {
    contentClientMocks.generateCampaignContent.mockImplementation(async (input: { sequenceIndex?: number }) => (
      input.sequenceIndex === 1
        ? { ok: false, error: { category: 'provider_error', message: 'generation failed', retryable: true } }
        : generatedContent
    ))
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await reachRhythmStep()

    fireEvent.click(screen.getByRole('button', { name: '创建开发任务' }))

    // 失败会退回内容步（生成按钮重新出现），且不创建活动。
    await waitFor(() => expect(screen.getByRole('button', { name: '生成渠道原生内容' })).toBeTruthy())
    expect(campaignClientMocks.createCampaign).not.toHaveBeenCalled()
    expect(screen.getByText('请先成功生成所有已选渠道的内容。')).toBeTruthy()
  })

  it('快速重复提交只创建一次活动', async () => {
    let resolveCreate!: (value: { ok: true; campaign: { id: string } }) => void
    campaignClientMocks.createCampaign.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve }))
    const onCreated = vi.fn()
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={onCreated} />)
    await reachRhythmStep()
    const submit = screen.getByRole('button', { name: '创建开发任务' })

    act(() => {
      submit.click()
      submit.click()
    })

    await waitFor(() => expect(campaignClientMocks.createCampaign).toHaveBeenCalledTimes(1))
    const input = campaignClientMocks.createCampaign.mock.calls[0]![0] as {
      leadIds: string[]
      steps: Array<{ channel: string; body: string }>
    }
    expect(input.leadIds).toEqual(['lead-verified-1'])
    // 客户开发 V1 纯 Email：默认节奏是「首轮 + 跟进」两个 Email 节点。
    expect(input.steps).toHaveLength(2)
    expect(input.steps.map((step) => step.channel)).toEqual(['email', 'email'])
    expect(input.steps.every((step) => step.body.trim().length > 0)).toBe(true)
    resolveCreate({ ok: true, campaign: { id: 'campaign-1' } })
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  })

  it('默认节奏是纯 Email 的首轮 + 跟进，不含其它渠道', async () => {
    render(<CreateCampaignWizard open onOpenChange={noop} onCreated={noop} />)
    await reachContentStep()
    fireEvent.click(screen.getByRole('button', { name: '生成渠道原生内容' }))
    await waitFor(() => expect(screen.getAllByText(/已生成预览/)).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    expect(screen.getByText('Email 首轮')).toBeTruthy()
    expect(screen.getByText('Email 跟进')).toBeTruthy()
    expect(screen.queryByText('LinkedIn 连接')).toBeNull()
    expect(screen.queryByText(/WhatsApp/)).toBeNull()
  })
})
