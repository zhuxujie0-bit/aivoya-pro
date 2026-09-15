// @vitest-environment jsdom
import { useState } from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import { renderWithLanguage } from '@/i18n/test-utils'
import { ReviewQueue } from './ReviewQueue'
import type { ReviewItem, ReviewState } from './data'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('framer-motion', async () => {
  const React = await import('react')
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    motion: new Proxy({}, {
      get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
        for (const key of ['initial', 'animate', 'exit', 'transition', 'layout', 'layoutId']) delete props[key]
        return React.createElement(String(tag), props, children as React.ReactNode)
      },
    }),
  }
})

const SOURCE_ITEM: ReviewItem = {
  id: 'review-source-id',
  type: 'content',
  title: '客户原文 agents.authorized',
  submittedBy: 'human',
  submitterName: '李四',
  submittedAt: '刚刚',
  preview: { subject: '已授权', body: '中文邮件正文' },
  compliance: { level: 'pass', text: '合规预检通过 · 待人工授权后外发' },
  impact: '待人工授权后进入发送队列',
  featured: true,
}

function ReviewHarness({ resolve }: { resolve?: (id: string, action: 'approve' | 'reject') => Promise<boolean> }) {
  const [states, setStates] = useState<Record<string, ReviewState>>({ [SOURCE_ITEM.id]: 'pending' })
  return <>
    <LanguageToggle />
    <ReviewQueue
      items={[SOURCE_ITEM]}
      states={states}
      realItemIds={resolve ? new Set([SOURCE_ITEM.id]) : undefined}
      onRealResolve={resolve}
      onResolve={(id, state) => setStates((current) => ({ ...current, [id]: state }))}
    />
  </>
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('review queue completion language', () => {
  it.each([
    // 本分支批准只记录审核结果，不承诺外发；活动仍需在详情页显式启动。
    { action: 'approve', ok: true, title: 'Approved, not sent', description: 'Open the development task details to confirm and start explicitly.' },
    { action: 'approve', ok: false, title: 'Authorization failed', description: 'The server did not confirm this action. Try again later.' },
    { action: 'reject', ok: true, title: 'Rejected', description: 'Reason: 理由保持原文 agents.rejected' },
    { action: 'reject', ok: false, title: 'Rejection failed', description: 'The server did not confirm this action. Try again later.' },
  ] as const)('uses the completion locale for $action with result $ok', async ({ action, ok, title, description }) => {
    let complete!: (result: boolean) => void
    const pending = new Promise<boolean>((resolve) => { complete = resolve })
    const resolve = vi.fn(() => pending)
    renderWithLanguage(<ReviewHarness resolve={resolve} />, { locale: 'zh' })
    if (action === 'approve') fireEvent.click(screen.getByRole('button', { name: '批准内容' }))
    else {
      fireEvent.click(screen.getByRole('button', { name: '驳回' }))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '理由保持原文 agents.rejected' } })
      fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))
    }
    expect(screen.getByRole('button', { name: '批准内容' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByText('EN'))
    expect(screen.getByText('客户原文 agents.authorized')).toBeTruthy()
    expect(screen.getByText('中文邮件正文')).toBeTruthy()
    expect(screen.getByText('Subject: 已授权')).toBeTruthy()
    expect(screen.getByText('合规预检通过 · 待人工授权后外发')).toBeTruthy()
    expect(screen.getByText('待人工授权后进入发送队列', { exact: false })).toBeTruthy()
    expect(resolve).toHaveBeenCalledExactlyOnceWith('review-source-id', action)
    await act(async () => { complete(ok) })
    expect(ok ? toast.success : toast.error).toHaveBeenCalledWith(title, { description })
    if (ok) expect(screen.queryByText('中文邮件正文')).toBeNull()
    else {
      expect(screen.getByText('中文邮件正文')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Approve content' })).toHaveProperty('disabled', false)
    }
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it.each([
    { button: '批准内容', title: 'Authorized', description: 'Shijie Agent will execute in the next sending window' },
    { button: '回滚', title: 'Rolled back to the manual version', description: '客户原文 agents.authorized · Audited and reversible' },
  ])('uses the completion locale after delayed $button', async ({ button, title, description }) => {
    vi.useFakeTimers()
    renderWithLanguage(<ReviewHarness />, { locale: 'zh' })
    fireEvent.click(screen.getByRole('button', { name: button }))
    fireEvent.click(screen.getByText('EN'))
    expect(toast.success).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(toast.success).toHaveBeenCalledWith(title, { description })
    expect(screen.queryByText('中文邮件正文')).toBeNull()
  })
})
