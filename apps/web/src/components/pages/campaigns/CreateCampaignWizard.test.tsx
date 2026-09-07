// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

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
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}))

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

afterEach(() => {
  cleanup()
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
})
