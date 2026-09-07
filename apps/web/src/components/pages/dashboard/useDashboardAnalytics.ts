import { useEffect, useState } from 'react'

import { getDashboardAnalytics, type DashboardAnalytics } from '@/lib/dashboard-analytics/client'

interface DashboardAnalyticsState {
  loading: boolean
  error: string | null
  analytics: DashboardAnalytics | null
  range: string | null
}

export function useDashboardAnalytics(range: string): Omit<DashboardAnalyticsState, 'range'> {
  const [state, setState] = useState<DashboardAnalyticsState>({ loading: true, error: null, analytics: null, range: null })

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    void getDashboardAnalytics(range, { signal: controller.signal }).then((result) => {
      if (cancelled) return
      if (result.ok) setState({ loading: false, error: null, analytics: result.analytics, range })
      else setState({ loading: false, error: result.message, analytics: null, range })
    }).catch((error) => {
      if (!cancelled && !(error instanceof DOMException && error.name === 'AbortError')) {
        setState({ loading: false, error: error instanceof Error ? error.message : '仪表盘数据加载失败。', analytics: null, range })
      }
    })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [range])

  return {
    loading: state.loading || state.range !== range,
    error: state.range === range ? state.error : null,
    analytics: state.range === range ? state.analytics : null,
  }
}
