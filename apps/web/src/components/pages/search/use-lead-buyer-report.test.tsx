// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useLeadBuyerReport } from './use-lead-buyer-report'

const savedReport = { version: 2, status: 'partial', generatedAt: '2026-09-10T08:00:00Z', fingerprint: 'saved', facts: [], sources: [], analysis: null }
const body = (name: string, report: unknown = null, progress?: string) => ({ ok: true, result: { id: name, company: { name }, contacts: [] }, report, progress })
const response = (value: unknown) => new Response(JSON.stringify(value))
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('does not fetch or start generation while the drawer is closed', () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  renderHook(() => useLeadBuyerReport(undefined))
  expect(fetch).not.toHaveBeenCalled()
})

it('reuses a saved partial report even when stale instead of charging another automatic attempt', async () => {
  const fetch = vi.fn(async () => response({ ...body('Saved company', savedReport), reportStale: true }))
  vi.stubGlobal('fetch', fetch)
  const { result } = renderHook(() => useLeadBuyerReport('saved'))
  await waitFor(() => expect(result.current.data?.report).toEqual(savedReport))
  expect(result.current.generating).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('starts one automatic generation under Strict Mode and stops after a failed attempt until retry is requested', async () => {
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => response(init?.method === 'POST' ? { ok: false, error: { code: 'UNAVAILABLE' } } : body('New company')))
  vi.stubGlobal('fetch', fetch)
  const { result, rerender } = renderHook(() => useLeadBuyerReport('new'), { wrapper: StrictMode })
  await waitFor(() => expect(result.current.error).toBe(true))
  rerender()
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  await act(async () => { await result.current.generate() })
  const posts = fetch.mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(posts).toHaveLength(2)
  expect(JSON.parse(String(posts[1][1]?.body))).toEqual({ refresh: true })
})

it('shows newly retrieved fields and analysis progress before the slow report finishes', async () => {
  vi.useFakeTimers()
  let finish: (value: Response) => void = () => {}
  let reads = 0
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return new Promise<Response>(resolve => { finish = resolve })
    reads++
    return response(reads === 1 ? body('New company') : { ...body('New company', null, 'analysis'), result: { id: 'new', company: { name: 'New company', employees: 120 }, contacts: [] } })
  })
  vi.stubGlobal('fetch', fetch)
  const { result, unmount } = renderHook(() => useLeadBuyerReport('new'))
  await act(async () => { await Promise.resolve() })
  expect(result.current.generating).toBe(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(result.current.data?.result.company).toMatchObject({ employees: 120 })
  expect(result.current.data?.progress).toBe('analysis')
  expect(result.current.data?.report).toBeNull()
  const generationSignal = fetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.signal
  unmount()
  expect(generationSignal?.aborted).not.toBe(true)
  const count = fetch.mock.calls.length
  finish(response(body('New company', savedReport)))
  await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
  expect(fetch).toHaveBeenCalledTimes(count)
})

it('ignores a completed generation for a previously opened company', async () => {
  let finish: (value: Response) => void = () => {}
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes('/first/') && init?.method === 'POST') return new Promise<Response>(resolve => { finish = resolve })
    return response(String(url).includes('/first/') ? body('First company') : body('Second company', savedReport))
  }))
  const { result, rerender } = renderHook(({ id }) => useLeadBuyerReport(id), { initialProps: { id: 'first' } })
  await waitFor(() => expect(result.current.generating).toBe(true))
  rerender({ id: 'second' })
  await waitFor(() => expect(result.current.data?.result.company.name).toBe('Second company'))
  await act(async () => { finish(response(body('First company', savedReport))) })
  expect(result.current.data?.result.company.name).toBe('Second company')
  expect(result.current.generating).toBe(false)
})

it('does not automatically generate when reading the saved report fails', async () => {
  const fetch = vi.fn(async () => response({ ok: false, error: { code: 'UNAVAILABLE' } }))
  vi.stubGlobal('fetch', fetch)
  const { result } = renderHook(() => useLeadBuyerReport('new'))
  await waitFor(() => expect(result.current.error).toBe(true))
  expect(fetch).toHaveBeenCalledTimes(1)
})
