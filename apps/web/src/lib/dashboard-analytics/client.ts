export interface DashboardAnalytics {
  ok: true
  range: 'today' | '7d' | '30d' | '90d'
  asOf: string
  funnel: Array<{
    key: string
    label: string
    copySource?: string
    value: number
    rateFromPrev: number | null
    definition: string
  }>
  previousFunnel: Array<{ key: string; value: number }>
  channels: Array<{ key: 'email' | 'linkedin' | 'whatsapp'; name: string; value: number; replyRate: number; color: string }>
  markets: Array<{ country: string; iso: string; customers: number; monthlyNew: number }>
  summary: {
    verified: { value: number; passRate: number | null }
    inquiries: { value: number; delta: number }
    deals: { count: number; amount: number | null; currency: string | null; deltaPct: number | null }
  }
}

export type DashboardAnalyticsErrorCopy = 'unavailable' | 'loadFailed'

export type DashboardAnalyticsResult =
  | { ok: true; analytics: DashboardAnalytics }
  | { ok: false; message: string; errorCopy?: DashboardAnalyticsErrorCopy }

export async function getDashboardAnalytics(
  range: string,
  options: { signal?: AbortSignal } = {},
): Promise<DashboardAnalyticsResult> {
  try {
    const response = await fetch(`/api/v1/dashboard/analytics?range=${encodeURIComponent(range)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: options.signal,
    })
    const body = await response.json() as Partial<DashboardAnalytics> & { error?: { code?: string; message?: string } }
    if (!response.ok || body.ok !== true) {
      const message = body.error?.message
      if (message == null) return { ok: false, message: '仪表盘数据加载失败。', errorCopy: 'loadFailed' }
      // Only the owned producer's explicit code marks translatable copy. Keep
      // untagged source messages, including identical and empty strings, raw.
      if (message !== '' && body.error?.code === 'dashboard_analytics_unavailable') {
        return { ok: false, message, errorCopy: 'unavailable' }
      }
      return { ok: false, message }
    }
    return { ok: true, analytics: body as DashboardAnalytics }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, message: error instanceof Error ? error.message : '仪表盘数据加载失败。', errorCopy: 'loadFailed' }
  }
}
