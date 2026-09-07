// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { GrowthRunPanel } from './GrowthRunPanel'

describe('GrowthRunPanel', () => {
  afterEach(() => cleanup())

  it('marks the four agents without production processors as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      status: 'done',
      agents: [
        { key: 'xiwei', name: 'Product Analysis', cnName: '析微', status: 'done' },
        { key: 'guanlan', name: 'Market Research', cnName: '观澜', status: 'done' },
        { key: 'lieying', name: 'Buyer Discovery', cnName: '猎影', status: 'done' },
        { key: 'zhiyin', name: 'Value Matching', cnName: '知音', status: 'done' },
        { key: 'zhibi', name: 'Content Generation', cnName: '执笔', status: 'unavailable' },
        { key: 'shouheng', name: 'Compliance Check', cnName: '守衡', status: 'unavailable' },
        { key: 'feishu', name: 'Outreach Execution', cnName: '拾节', status: 'unavailable' },
        { key: 'fupan', name: 'Outcome Review', cnName: '复盘', status: 'unavailable' },
      ],
    }), { status: 200 })))

    render(<GrowthRunPanel runId="growth-run-1" />)

    expect(await screen.findByText('完成 4/4 · 未上线 4')).toBeTruthy()
    expect(screen.getAllByText('· 未上线')).toHaveLength(4)
  })
})
