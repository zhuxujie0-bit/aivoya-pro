import type { AnalyticsDto } from '@/server/analytics-api'
import { originalText, type Locale } from '@/i18n/types'

const ANALYTICS_UNAVAILABLE_FALLBACK = originalText('数据暂不可用，请稍后重试。')

export type AnalyticsResult =
  | { ok: true; analytics: AnalyticsDto }
  | { ok: false; message: string; localFallback?: true }

export async function getAnalytics(
  range: string,
  options: { signal?: AbortSignal } = {},
): Promise<AnalyticsResult> {
  try {
    const response = await fetch(`/api/v1/analytics/overview?range=${encodeURIComponent(range)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: options.signal,
    })
    const body = await response.json() as Partial<AnalyticsDto> & { error?: { message?: string } }
    if (!response.ok || body.ok !== true) {
      return body.error?.message != null
        ? { ok: false, message: body.error.message }
        : { ok: false, message: ANALYTICS_UNAVAILABLE_FALLBACK, localFallback: true }
    }
    return { ok: true, analytics: body as AnalyticsDto }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, message: ANALYTICS_UNAVAILABLE_FALLBACK, localFallback: true }
  }
}

export function formatAnalyticsNumber(value: number): string {
  return value.toLocaleString('en-US')
}

export function formatAnalyticsTimestamp(value: string, locale: Locale = 'zh'): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour12: false })
}
