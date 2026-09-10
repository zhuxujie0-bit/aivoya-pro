// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { LeadBuyerReportPanel } from './LeadBuyerReport'
import { useLeadBuyerReport } from './use-lead-buyer-report'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear() })

function View({ id = 'lead-1' }: { id?: string }) {
  const report = useLeadBuyerReport(id)
  const { setLocale } = useLanguage()
  return <><button onClick={() => setLocale('en')}>English</button><LeadBuyerReportPanel state={report} /></>
}
const result = { id: 'lead-1', company: { name: '原名 Tools' }, contacts: [] }
const report = { version: 1, status: 'ready', generatedAt: '2026-09-10T08:00:00Z', fingerprint: 'abc', facts: [{ id: 'company.employees', label: 'employees', value: 120, sourceIds: [] }], sources: [{ capability: 'company', status: 'ready' }], analysis: { summary: { zh: '原名 Tools 有 120 名员工。', en: '原名 Tools has 120 employees.', evidenceIds: ['company.employees'] }, purchaseSignals: [], suggestedApproach: null } }

describe('buyer report drawer', () => {
  it('reads on open, generates only on request, and toggles generated bilingual content without refetching', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => new Response(JSON.stringify({ ok: true, result, report: init?.method === 'POST' ? report : null })))
    vi.stubGlobal('fetch', fetch)
    render(<LanguageProvider><View /></LanguageProvider>)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(fetch.mock.calls[0][1]?.method).toBe('GET')
    fireEvent.click(screen.getByText('English'))
    fireEvent.click(await screen.findByRole('button', { name: 'Generate buyer report' }))
    expect(await screen.findByText('原名 Tools has 120 employees.')).toBeTruthy()
    expect(screen.getByText('No buying signals confirmed by the available data.')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][1]?.method).toBe('POST')
    expect(screen.queryByText('58')).toBeNull()
  })

  it('ignores an earlier company’s delayed response after switching leads', async () => {
    let finish: (value: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('lead-1') ? new Promise<Response>(resolve => { finish = resolve }) : Promise.resolve(new Response(JSON.stringify({ ok: true, result: { ...result, id: 'lead-2' }, report: null })))))
    const view = render(<LanguageProvider><View /></LanguageProvider>)
    view.rerender(<LanguageProvider><View id="lead-2" /></LanguageProvider>)
    await act(async () => { finish(new Response(JSON.stringify({ ok: true, result, report }))) })
    expect(screen.queryByText('原名 Tools 有 120 名员工。')).toBeNull()
  })
})
