import { useEffect, useState } from 'react'

import { getDashboardAnalytics, type DashboardAnalytics, type DashboardAnalyticsErrorCopy } from '@/lib/dashboard-analytics/client'
import { useLanguage } from '@/i18n/LanguageProvider'

interface DashboardAnalyticsState {
  loading: boolean
  error: string | null
  errorCopy?: DashboardAnalyticsErrorCopy
  analytics: DashboardAnalytics | null
  range: string | null
}

export function useDashboardAnalytics(range: string): Omit<DashboardAnalyticsState, 'range' | 'errorCopy'> {
  const { t } = useLanguage()
  const [state, setState] = useState<DashboardAnalyticsState>({ loading: true, error: null, analytics: null, range: null })

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    void getDashboardAnalytics(range, { signal: controller.signal }).then((result) => {
      if (cancelled) return
      if (result.ok) setState({ loading: false, error: null, analytics: result.analytics, range })
      else setState({ loading: false, error: result.message, errorCopy: result.errorCopy, analytics: null, range })
    }).catch((error) => {
      if (!cancelled && !(error instanceof DOMException && error.name === 'AbortError')) {
        setState({
          loading: false,
          error: error instanceof Error ? error.message : '仪表盘数据加载失败。',
          errorCopy: error instanceof Error ? undefined : 'loadFailed',
          analytics: null,
          range,
        })
      }
    })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [range])

  const error = state.errorCopy === 'unavailable'
    ? t('dashboard.analyticsUnavailableDescription')
    : state.errorCopy === 'loadFailed'
      ? t('dashboard.analyticsLoadFailed')
      : state.error

  return {
    loading: state.loading || state.range !== range,
    error: state.range === range ? error : null,
    analytics: state.range === range ? state.analytics : null,
  }
}
