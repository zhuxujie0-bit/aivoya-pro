import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { generateLeadBuyerReport, readLeadBuyerReport, type BuyerReportResponse } from '@/lib/search-leads/client'

export function useLeadBuyerReport(leadId: string | undefined) {
  const [state, setState] = useState<{ leadId: string; data?: BuyerReportResponse; error?: boolean; generating?: boolean }>()
  const activeLead = useRef(leadId)
  const sequence = useRef(0)
  useLayoutEffect(() => { activeLead.current = leadId }, [leadId])

  useEffect(() => {
    if (!leadId) return
    const token = ++sequence.current
    const controller = new AbortController()
    void readLeadBuyerReport(leadId, { apiBaseUrl: import.meta.env.VITE_API_BASE_URL, signal: controller.signal }).then(data => {
      if (controller.signal.aborted || token !== sequence.current) return
      setState(previous => ({ leadId, ...(data.ok ? { data } : { data: previous?.leadId === leadId ? previous.data : undefined, error: true }) }))
    }).catch(() => {
      if (!controller.signal.aborted && token === sequence.current) setState(previous => ({ leadId, data: previous?.leadId === leadId ? previous.data : undefined, error: true }))
    })
    const invalidate = () => { sequence.current++ }
    return () => { controller.abort(); invalidate() }
  }, [leadId])

  const run = useCallback(async (generate: boolean) => {
    if (!leadId) return
    const token = ++sequence.current
    if (generate) setState(previous => ({ leadId, data: previous?.leadId === leadId ? previous.data : undefined, generating: true }))
    try {
      const data = await (generate ? generateLeadBuyerReport : readLeadBuyerReport)(leadId, { apiBaseUrl: import.meta.env.VITE_API_BASE_URL })
      if (token !== sequence.current || activeLead.current !== leadId) return
      setState(previous => ({ leadId, ...(data.ok ? { data } : { data: previous?.leadId === leadId ? previous.data : undefined, error: true }) }))
    } catch {
      if (token === sequence.current && activeLead.current === leadId) setState(previous => ({ leadId, data: previous?.leadId === leadId ? previous.data : undefined, error: true }))
    }
  }, [leadId])
  const current = state?.leadId === leadId ? state : undefined
  return { data: current?.data, error: Boolean(current?.error), loading: Boolean(leadId) && !current, generating: Boolean(current?.generating), generate: () => run(true), reload: () => run(false) }
}
