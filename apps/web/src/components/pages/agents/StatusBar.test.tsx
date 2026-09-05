// @vitest-environment jsdom

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { StatusBar } from './StatusBar'

describe('Agent status bar', () => {
  it('shows an unavailable state instead of zero when the summary request failed', () => {
    render(
      <StatusBar
        runningCount={null}
        today={null}
        pendingCount={0}
        onGoReview={() => undefined}
      />,
    )

    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.getAllByText('数据暂不可用').length).toBeGreaterThan(0)
    expect(screen.queryByText('0/8')).toBeNull()
  })

  it('renders the database-backed daily metrics when available', () => {
    render(
      <StatusBar
        runningCount={0}
        today={{ executionCount: 7, successRate: 0.75, averageDurationMs: 1_500 }}
        pendingCount={0}
        onGoReview={() => undefined}
      />,
    )

    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByText('75%')).toBeTruthy()
    expect(screen.getAllByText(/平均耗时 1\.5s/).length).toBeGreaterThan(0)
  })
})
