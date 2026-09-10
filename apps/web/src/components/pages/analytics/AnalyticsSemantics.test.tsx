// @vitest-environment jsdom

import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderWithLanguage } from '@/i18n/test-utils'
import { CompareFunnel } from './CompareFunnel'
import { TrendChart } from './TrendChart'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('Analytics metric semantics', () => {
  it('explains an undefined cohort conversion and renders it without a fake percentage', () => {
    renderWithLanguage(<CompareFunnel compare funnel={[
      { key: 'discovered', label: 'Discover', value: 0, prev: 0, rateFromPrev: null, deltaPt: null },
      { key: 'verified', label: 'Verify', value: 3, prev: 1, rateFromPrev: null, deltaPt: null },
    ]} />, { locale: 'en' })

    expect(screen.getByText('—')).toBeTruthy()
    expect(screen.queryByText('undefined%')).toBeNull()
    expect(screen.getByText(/previous-stage cohort is empty/u)).toBeTruthy()
  })

  it('labels the trend with the selected window in English', () => {
    renderWithLanguage(<TrendChart
      points={[{ date: '2026-09-05', label: '09-05', reached: 1, opened: 0, replied: 0, inquiry: 0, deal: 0 }]}
      replyRate={null}
      previousReplyRate={null}
      rangeDays={7}
    />, { locale: 'en' })

    expect(screen.getByText('Growth trend · Last 7 days')).toBeTruthy()
  })
})
