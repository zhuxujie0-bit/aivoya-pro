// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ReviewQueue } from './ReviewQueue'
import { runReviewActionsWithConcurrency } from './review-actions'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(cleanup)

describe('ReviewQueue live state', () => {
  it('does not claim everything is processed when the initial load failed', () => {
    render(<ReviewQueue items={[]} states={{}} onResolve={() => {}} loading={false} error stale={false} onRetry={() => {}} />)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByText('全部内容已处理')).toBeNull()
    expect((screen.getByRole('button', { name: '全部通过' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('runs bulk actions with bounded concurrency and records failures', async () => {
    let active = 0
    let maxActive = 0
    const results = await runReviewActionsWithConcurrency([0, 1, 2, 3, 4, 5], 4, async (value) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await Promise.resolve()
      active -= 1
      return value !== 3
    })
    expect(maxActive).toBeLessThanOrEqual(4)
    expect(results).toEqual([true, true, true, false, true, true])
  })

  it('resolves only items the real backend approved during bulk action', async () => {
    const items = ['message-1', 'message-2'].map((id) => ({
      id, type: 'content' as const, title: id, submittedBy: 'zhibi' as const, submittedAt: '刚刚',
      preview: { body: 'Body' }, compliance: { level: 'pass' as const, text: 'pass' }, impact: 'impact',
    }))
    const onResolve = vi.fn()
    const onRealResolve = vi.fn(async (id: string) => id === 'message-1')
    render(<ReviewQueue
      items={items}
      states={{ 'message-1': 'pending', 'message-2': 'pending' }}
      onResolve={onResolve}
      realItemIds={new Set(items.map((item) => item.id))}
      onRealResolve={onRealResolve}
    />)
    fireEvent.click(screen.getByRole('button', { name: '全部通过' }))
    fireEvent.click(screen.getByRole('button', { name: '确认全部批准' }))
    await waitFor(() => expect(onRealResolve).toHaveBeenCalledTimes(2))
    expect(onResolve).toHaveBeenCalledTimes(1)
    expect(onResolve).toHaveBeenCalledWith('message-1', 'approved')
  })
})
