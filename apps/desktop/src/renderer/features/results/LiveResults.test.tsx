// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { LiveResults } from './LiveResults.js'

afterEach(cleanup)

const candidate = {
  candidate: {
    candidateId: '10000000-0000-4000-8000-000000000010', displayName: 'Acme Fasteners',
    companyRoles: ['distributor'], primaryDomain: 'acme.example', websiteUrl: 'https://acme.example/',
    address: '1 Industrial Way, Stuttgart', contacts: [
      { kind: 'email', value: 'sales@acme.example', normalizedValue: 'sales@acme.example' },
      { kind: 'phone', value: '+49 711 123456', normalizedValue: '+49711123456' },
      { kind: 'linkedin', value: 'https://linkedin.com/company/acme', normalizedValue: 'https://linkedin.com/company/acme' },
    ], externalIdentities: [], confidence: 0.8, evidence: [],
    sources: [{ sourceId: '10000000-0000-4000-8000-000000000011', provider: 'google_lens', sourceUrl: 'https://www.google.com/search?q=acme&udm=2', query: 'acme', pageTitle: 'Google Images', collectedAt: '2026-09-01T00:00:00.000Z', metadata: { distanceKm: 12, websiteEnrichment: 'completed' } }],
  }, taskId: 'task-1', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', duplicateState: 'unique',
}

function bridge(status = 'running'): AivoyaDesktopBridge {
  return {
    results: { list: async () => ({ candidates: [candidate], duplicateGroups: [] }) },
    tasks: { list: async () => [{ id: 'task-1', status }] },
  } as unknown as AivoyaDesktopBridge
}

describe('LiveResults', () => {
  it('collapses company detail by default and exposes it with an accessible toggle', async () => {
    render(<LiveResults bridge={bridge()} taskId="task-1" />)
    const toggle = await screen.findByRole('button', { name: /Acme Fasteners/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/来源：google_lens/)).toBeNull()

    await userEvent.setup().click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/来源：google_lens/)).toBeTruthy()
    expect(screen.getByText(/1 Industrial Way/)).toBeTruthy()
  })

  it.each(['paused', 'needs_user', 'user_controlled'])('does not call %s a completed collection', async (status) => {
    render(<LiveResults bridge={bridge(status)} taskId="task-1" />)
    await screen.findByText('Acme Fasteners')
    expect(screen.queryByText(/采集完成/)).toBeNull()
  })

  it('shows a completed enrichment failure rather than leaving the candidate silently idle', async () => {
    const failed = {
      ...candidate,
      candidate: { ...candidate.candidate, sources: [{ ...candidate.candidate.sources[0]!, metadata: { websiteEnrichment: 'failed' } }] },
    }
    const failedBridge = {
      results: { list: async () => ({ candidates: [failed], duplicateGroups: [] }) },
      tasks: { list: async () => [{ id: 'task-1', status: 'running' }] },
    } as unknown as AivoyaDesktopBridge
    render(<LiveResults bridge={failedBridge} taskId="task-1" />)
    expect(await screen.findByText('官网暂不可达')).toBeTruthy()
  })
})

describe('LiveResults whole-panel collapse', () => {
  it('collapses the whole results area to a counted rail and expands it accessibly', async () => {
    const onCollapsedChange = vi.fn()
    const view = render(<LiveResults bridge={bridge()} taskId="task-1" collapsed={false} onCollapsedChange={onCollapsedChange} />)
    const collapse = await screen.findByRole('button', { name: '收起实时采集结果' })
    expect(collapse.getAttribute('aria-expanded')).toBe('true')

    await userEvent.setup().click(collapse)
    expect(onCollapsedChange).toHaveBeenCalledWith(true)

    view.rerender(<LiveResults bridge={bridge()} taskId="task-1" collapsed onCollapsedChange={onCollapsedChange} />)
    const expand = await screen.findByRole('button', { name: '展开实时采集结果' })
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    expect(expand.textContent).toMatch(/1.*企业/u)
    expect(screen.queryByText('Acme Fasteners')).toBeNull()

    await userEvent.setup().click(expand)
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false)
  })

  it('calls a failed zero-result task a failure rather than a completed empty collection', async () => {
    const failedBridge = {
      results: { list: async () => ({ candidates: [], duplicateGroups: [] }) },
      tasks: { list: async () => [{ id: 'task-1', status: 'failed' }] },
    } as unknown as AivoyaDesktopBridge
    render(<LiveResults bridge={failedBridge} taskId="task-1" />)

    expect(await screen.findByText('采集失败，未生成候选')).toBeTruthy()
    expect(screen.queryByText('这次采集没有发现客户')).toBeNull()
  })
})
