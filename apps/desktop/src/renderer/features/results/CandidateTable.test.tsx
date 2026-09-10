// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CandidateTable } from './CandidateTable.js'

afterEach(cleanup)

const item = {
  candidate: {
    candidateId: '10000000-0000-4000-8000-000000000010', displayName: 'Acme Fasteners', companyRoles: ['distributor'],
    websiteUrl: 'https://acme.example/', primaryDomain: 'acme.example', address: '1 Industrial Way', contacts: [
      { kind: 'email', value: 'sales@acme.example', normalizedValue: 'sales@acme.example' },
      { kind: 'phone', value: '+49 711 123456', normalizedValue: '+49711123456' },
    ], externalIdentities: [], confidence: 0.8, evidence: [],
    sources: [{ sourceId: '10000000-0000-4000-8000-000000000011', provider: 'google_lens', sourceUrl: 'https://www.google.com/search?q=acme&udm=2', query: 'acme', pageTitle: 'Google 图片', collectedAt: '2026-09-01T00:00:00.000Z' }],
  }, taskId: 'task-1', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', duplicateState: 'unique',
}

describe('CandidateTable', () => {
  it('expands details accessibly without opening or selecting the candidate', async () => {
    const onOpen = vi.fn()
    const onSelect = vi.fn()
    render(<CandidateTable candidates={[item] as never} selected={new Set()} onSelect={onSelect} onSelectAll={() => undefined} onOpen={onOpen} />)
    const toggle = screen.getByRole('button', { name: '展开 Acme Fasteners' })

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await userEvent.setup().click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/官网：https:\/\/acme.example/)).toBeTruthy()
    expect(screen.getByText(/sales@acme.example/)).toBeTruthy()
    expect(screen.getByText(/来源：google_lens/)).toBeTruthy()
    expect(onOpen).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })
})
