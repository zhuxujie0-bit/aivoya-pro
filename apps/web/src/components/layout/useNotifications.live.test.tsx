// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { listCampaigns } from '@/lib/campaigns/client'
import { useNotifications } from './useNotifications'

vi.mock('@/lib/email/inbox-client', () => ({ listLiveConversations: vi.fn(async () => ({ ok: true, conversations: [], counts: { unreadCount: 0 } })) }))
vi.mock('@/lib/search-leads/client', () => ({ listTask3Leads: vi.fn(async () => ({ ok: true, leads: [] })) }))
vi.mock('@/lib/campaigns/client', () => ({
  CAMPAIGN_REVIEWS_CHANGED_EVENT: 'aivoya:campaign-reviews-changed',
  listCampaigns: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(listCampaigns).mockResolvedValue({ ok: true, campaigns: [{ pendingReviewCount: 2 } as never] })
})

afterEach(() => { vi.clearAllMocks() })

describe('useNotifications campaign review refresh', () => {
  it('refreshes to a real zero after the review event', async () => {
    const { result } = renderHook(() => useNotifications())
    await waitFor(() => expect(result.current.pendingReviewCount).toBe(2))
    vi.mocked(listCampaigns).mockResolvedValue({ ok: true, campaigns: [] })
    act(() => window.dispatchEvent(new Event('aivoya:campaign-reviews-changed')))
    await waitFor(() => expect(result.current.pendingReviewCount).toBe(0))
  })

  it('preserves the last count when an event refresh fails', async () => {
    const { result } = renderHook(() => useNotifications())
    await waitFor(() => expect(result.current.pendingReviewCount).toBe(2))
    vi.mocked(listCampaigns).mockResolvedValue({ ok: false, campaigns: [], error: { message: 'offline' } })
    act(() => window.dispatchEvent(new Event('aivoya:campaign-reviews-changed')))
    await waitFor(() => expect(vi.mocked(listCampaigns).mock.calls.length).toBeGreaterThan(1))
    expect(result.current.pendingReviewCount).toBe(2)
  })

  it('aborts an in-flight event refresh on unmount', async () => {
    let observedSignal: AbortSignal | undefined
    let resolveRefresh!: (value: { ok: true; campaigns: [] }) => void
    const { result, unmount } = renderHook(() => useNotifications())
    await waitFor(() => expect(result.current.pendingReviewCount).toBe(2))
    vi.mocked(listCampaigns).mockImplementation((config) => {
      observedSignal = config.signal
      return new Promise((resolve) => { resolveRefresh = resolve })
    })
    act(() => window.dispatchEvent(new Event('aivoya:campaign-reviews-changed')))
    await waitFor(() => expect(observedSignal).toBeDefined())
    unmount()
    expect(observedSignal?.aborted).toBe(true)
    resolveRefresh({ ok: true, campaigns: [] })
  })
})
