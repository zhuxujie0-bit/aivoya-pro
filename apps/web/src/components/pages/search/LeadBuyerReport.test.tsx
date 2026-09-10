// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
  it.each([undefined, 0, 250])('keeps product shipment counts separate from the company total (%s)', async total => {
    const saved = { ...report, facts: [...report.facts,
      { id: 'trade.products.0.shipments', label: 'shipments', value: 24, sourceIds: ['customs'], subject: 'Hand tools' },
      ...(total === undefined ? [] : [{ id: 'trade.shipments', label: 'shipments', value: total, sourceIds: ['customs'] }]),
    ] }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, result, report: saved }))))
    render(<LanguageProvider><View /></LanguageProvider>)
    await screen.findByText('原名 Tools 有 120 名员工。')
    fireEvent.click(screen.getByText('English'))
    const metric = within(screen.getByText('Historical import shipments').parentElement!)
    expect(metric.queryByText('24')).toBeNull()
    expect(metric.getByText(total === undefined ? 'Not available' : String(total))).toBeTruthy()
  })

  it('restores intelligence, dated timeline and recommendations using saved model text in both languages', async () => {
    const saved = { ...report, version: 2, facts: [...report.facts, { id: 'trade.latestShipment', label: 'latestShipment', value: '2026-07-01', sourceIds: ['customs'] }], analysis: { ...report.analysis,
      timeline: [{ dateFactId: 'trade.latestShipment', statement: { zh: '最近一次进口记录。', en: 'Latest recorded import activity.', evidenceIds: ['trade.latestShipment'] } }],
      recommendations: { valuePoint: { zh: '先询问实际工具规格。', en: 'Start by asking about the required tool specifications.', evidenceIds: ['company.employees'] }, channelAdvice: null },
      contactStrategy: null, linkedinSearch: null, publicQueries: [], outreachDrafts: { email: null, linkedin: null, whatsapp: null },
    } }
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, result, report: saved, reportStale: true })))
    vi.stubGlobal('fetch', fetch)
    render(<LanguageProvider><View /></LanguageProvider>)
    expect(await screen.findByText('最近一次进口记录。')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '买家情报包' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '信号时间线' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'AI 建议' })).toBeTruthy()
    expect(screen.getByText('2026-07-01', { selector: 'time' })).toBeTruthy()
    expect(screen.getByText('先询问实际工具规格。')).toBeTruthy()
    fireEvent.click(screen.getByText('English'))
    expect(screen.getByRole('heading', { name: 'Buyer intelligence package' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Signal timeline' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'AI recommendations' })).toBeTruthy()
    expect(screen.getByText('Latest recorded import activity.')).toBeTruthy()
    expect(screen.getByText('Start by asking about the required tool specifications.')).toBeTruthy()
    expect(screen.getByText(/Saved report.*refresh/i)).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps all three sections visible while automatically preparing a new report', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => init?.method === 'POST' ? new Promise<Response>(() => {}) : new Response(JSON.stringify({ ok: true, result, report: null }))))
    render(<LanguageProvider><View /></LanguageProvider>)
    expect((await screen.findByRole('button', { name: '正在整理资料…' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '买家情报包' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '信号时间线' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'AI 建议' })).toBeTruthy()
    expect(screen.queryByText('58')).toBeNull()
  })

  it('automatically generates missing intelligence on open and toggles the saved languages without refetching', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => new Response(JSON.stringify({ ok: true, result, report: init?.method === 'POST' ? report : null })))
    vi.stubGlobal('fetch', fetch)
    render(<LanguageProvider><View /></LanguageProvider>)
    expect(await screen.findByText('原名 Tools 有 120 名员工。')).toBeTruthy()
    expect(fetch.mock.calls[0][1]?.method).toBe('GET')
    fireEvent.click(screen.getByText('English'))
    expect(await screen.findByText('原名 Tools has 120 employees.')).toBeTruthy()
    expect(screen.getByText('No buying signals confirmed by the available data.')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][1]?.method).toBe('POST')
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({ onlyIfMissing: true })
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
