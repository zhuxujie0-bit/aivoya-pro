import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ensureLeadBuyerReport, generateLeadBuyerReport, readLeadBuyerReport, type BuyerReportResponse, type Task3ApiResponse } from '@/lib/search-leads/client'

export function useLeadBuyerReport(leadId: string | undefined) {
  const [state, setState] = useState<{ leadId: string; data?: BuyerReportResponse; error?: boolean; generating?: boolean }>()
  const activeLead = useRef(leadId)
  const sequence = useRef(0)
  const cleanupRequest = useRef<() => void>(() => {})
  useLayoutEffect(() => { activeLead.current = leadId }, [leadId])

  const run = useCallback(async (mode: 'open' | 'refresh' | 'read') => {
    if (!leadId) return
    cleanupRequest.current()
    const token = ++sequence.current
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let finished = false
    const current = () => !finished && token === sequence.current && activeLead.current === leadId
    const stop = () => { finished = true; clearTimeout(timer); controller.abort() }
    cleanupRequest.current = stop
    const config = { apiBaseUrl: import.meta.env.VITE_API_BASE_URL }
    const read = () => readLeadBuyerReport(leadId, { ...config, signal: controller.signal })
    const show = (data: Task3ApiResponse<BuyerReportResponse>, generating = false) => {
      if (!current()) return
      setState(previous => ({ leadId, generating, ...(data.ok ? { data } : { data: previous?.leadId === leadId ? previous.data : undefined, error: true }) }))
    }
    const poll = async () => {
      try {
        const data = await read()
        if (current() && data.ok) show(data, true)
      } catch { /* A transient progress-read failure does not cancel generation. */ }
      if (current()) timer = setTimeout(() => void poll(), 2500)
    }
    try {
      if (mode !== 'refresh') {
        const data = await read()
        if (!current()) return
        show(data)
        if (!data.ok || (data.report !== null && !data.progress) || (mode === 'read' && !data.progress)) return
      }
      if (!current()) return
      setState(previous => ({ leadId, data: previous?.leadId === leadId ? previous.data : undefined, generating: true }))
      timer = setTimeout(() => void poll(), 1500)
      // Only reads are aborted when the drawer closes. Generation keeps running and saves on the server.
      const data = await (mode === 'refresh' ? generateLeadBuyerReport : ensureLeadBuyerReport)(leadId, config)
      show(data)
    } catch {
      if (current()) setState(previous => ({ leadId, data: previous?.leadId === leadId ? previous.data : undefined, error: true }))
    } finally { stop() }
  }, [leadId])

  useEffect(() => {
    void run('open')
    return () => { cleanupRequest.current() }
  }, [run])
  const current = state?.leadId === leadId ? state : undefined
  return { data: current?.data, error: Boolean(current?.error), loading: Boolean(leadId) && !current, generating: Boolean(current?.generating), generate: () => run('refresh'), reload: () => run('read') }
}
