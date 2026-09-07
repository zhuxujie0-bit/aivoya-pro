import type { AnalyticsDto } from '@/server/analytics-api'

export type AnalyticsResult =
  | { ok: true; analytics: AnalyticsDto }
  | { ok: false; message: string }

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
    if (!response.ok || body.ok !== true) return { ok: false, message: body.error?.message ?? '数据暂不可用，请稍后重试。' }
    return { ok: true, analytics: body as AnalyticsDto }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, message: '数据暂不可用，请稍后重试。' }
  }
}

export function formatAnalyticsNumber(value: number): string {
  return value.toLocaleString('en-US')
}

export function formatAnalyticsTimestamp(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('zh-CN', { hour12: false })
}
