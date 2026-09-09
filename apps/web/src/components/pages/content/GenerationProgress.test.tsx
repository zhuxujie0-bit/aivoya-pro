// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { GenerationProgress } from './GenerationProgress'

afterEach(() => {
  cleanup()
})

describe('GenerationProgress', () => {
  it('renders the weighted percentage and the current phase label', () => {
    render(
      <GenerationProgress
        checkpoints={[
          { step: 'EVIDENCE', status: 'SUCCEEDED' },
          { step: 'IMAGE_GENERATION', status: 'RUNNING' },
        ]}
      />,
    )

    expect(screen.getByText('30%')).toBeTruthy()
    // "生成产品图" appears twice by design: once as the headline current-phase label, once as
    // the phase-bar caption below the step indicators.
    expect(screen.getAllByText('生成产品图').length).toBe(2)
    expect(screen.getByText('正在调用图像模型生成多角度产品图…')).toBeTruthy()
  })

  it('shows "已完成" once every checkpoint has succeeded', () => {
    render(
      <GenerationProgress
        checkpoints={[
          { step: 'EVIDENCE', status: 'SUCCEEDED' },
          { step: 'IMAGE_GENERATION', status: 'SUCCEEDED' },
          { step: 'REGIONAL_COPY_ZH_CN', status: 'SUCCEEDED' },
          { step: 'REGIONAL_COPY_EN_US', status: 'SUCCEEDED' },
          { step: 'BROCHURE_SPEC_ZH_CN', status: 'SUCCEEDED' },
          { step: 'BROCHURE_SPEC_EN_US', status: 'SUCCEEDED' },
          { step: 'HTML_ZH_CN', status: 'SUCCEEDED' },
          { step: 'HTML_EN_US', status: 'SUCCEEDED' },
          { step: 'PDF_ZH_CN', status: 'SUCCEEDED' },
          { step: 'PDF_EN_US', status: 'SUCCEEDED' },
          { step: 'MANIFEST', status: 'SUCCEEDED' },
        ]}
      />,
    )

    expect(screen.getByText('100%')).toBeTruthy()
    expect(screen.getByText('已完成')).toBeTruthy()
  })

  it('shows a failed-step message and marks the phase failed', () => {
    render(
      <GenerationProgress
        checkpoints={[
          { step: 'EVIDENCE', status: 'SUCCEEDED' },
          { step: 'IMAGE_GENERATION', status: 'FAILED' },
        ]}
      />,
    )

    expect(screen.getByText('此步骤失败')).toBeTruthy()
    expect(screen.getByLabelText('生成产品图：失败')).toBeTruthy()
  })

  it('shows the waiting-on-provider message', () => {
    render(
      <GenerationProgress
        checkpoints={[
          { step: 'EVIDENCE', status: 'SUCCEEDED' },
          { step: 'IMAGE_GENERATION', status: 'WAITING_PROVIDER' },
        ]}
      />,
    )

    expect(screen.getByText('等待供应商响应…')).toBeTruthy()
  })

  it('renders and ticks a live mm:ss elapsed timer from startedAt', () => {
    vi.useFakeTimers()
    const now = new Date('2026-09-02T10:00:00.000Z')
    vi.setSystemTime(now)
    const startedAt = new Date(now.getTime() - 65_000)

    render(<GenerationProgress checkpoints={[]} startedAt={startedAt} />)
    expect(screen.getByLabelText('已耗时').textContent).toBe('已耗时 01:05')

    act(() => {
      vi.advanceTimersByTime(3_000)
    })
    expect(screen.getByLabelText('已耗时').textContent).toBe('已耗时 01:08')

    vi.useRealTimers()
  })

  it('omits the timer entirely when startedAt is not provided', () => {
    render(<GenerationProgress checkpoints={[]} />)
    expect(screen.queryByLabelText('已耗时')).toBeNull()
  })

  it('reports how long a finished run took, not how long ago it was queued', () => {
    // Reopening a completed job used to measure against the current clock: a manual that
    // actually took 35s was reported as "95:55" when the dialog restored it 96 minutes later.
    vi.useFakeTimers()
    const startedAt = new Date('2026-09-09T03:32:54.000Z')
    const finishedAt = new Date('2026-09-09T03:33:29.000Z')
    vi.setSystemTime(new Date('2026-09-09T05:08:49.000Z'))

    render(
      <GenerationProgress
        checkpoints={[
          'EVIDENCE', 'IMAGE_GENERATION',
          'REGIONAL_COPY_ZH_CN', 'REGIONAL_COPY_EN_US',
          'BROCHURE_SPEC_ZH_CN', 'BROCHURE_SPEC_EN_US', 'HTML_ZH_CN', 'HTML_EN_US',
          'PDF_ZH_CN', 'PDF_EN_US', 'MANIFEST',
        ].map((step) => ({ step, status: 'SUCCEEDED' }))}
        startedAt={startedAt}
        finishedAt={finishedAt}
      />,
    )

    expect(screen.getByLabelText('已耗时').textContent).toBe('已耗时 00:35')

    vi.useRealTimers()
  })

  it('still measures against the clock while the run is unfinished', () => {
    vi.useFakeTimers()
    const now = new Date('2026-09-09T03:33:00.000Z')
    vi.setSystemTime(now)

    render(
      <GenerationProgress
        checkpoints={[{ step: 'EVIDENCE', status: 'RUNNING' }]}
        startedAt={new Date(now.getTime() - 20_000)}
        finishedAt={new Date('2026-09-09T00:00:00.000Z')}
      />,
    )

    expect(screen.getByLabelText('已耗时').textContent).toBe('已耗时 00:20')

    vi.useRealTimers()
  })

  it('cleans up its interval on unmount without throwing', () => {
    vi.useFakeTimers()
    const clearSpy = vi.spyOn(window, 'clearInterval')
    const { unmount } = render(
      <GenerationProgress checkpoints={[]} startedAt={new Date()} />,
    )
    unmount()
    expect(clearSpy).toHaveBeenCalled()
    clearSpy.mockRestore()
    vi.useRealTimers()
  })
})
