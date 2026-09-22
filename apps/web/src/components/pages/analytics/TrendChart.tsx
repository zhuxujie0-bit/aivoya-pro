import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AnalyticsLoading, AnalyticsUnavailable } from './AnalyticsBlockState'
import { InfoTip } from './InfoTip'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

export interface TrendPoint {
  date: string
  label: string
  reached: number
  opened: number
  replied: number
  inquiry: number
  deal: number
}

type MetricKey = 'reached' | 'opened' | 'replied' | 'inquiry' | 'deal'

const METRICS: readonly { key: MetricKey; labelKey: TranslationKey; color: string; gradient?: boolean; width: number }[] = [
  { key: 'reached', labelKey: 'analytics.metricReached', color: '#265947', gradient: true, width: 2 },
  { key: 'opened', labelKey: 'analytics.metricOpened', color: '#7AAE97', width: 2 },
  { key: 'replied', labelKey: 'analytics.metricReplied', color: '#D98E2B', width: 2 },
  { key: 'inquiry', labelKey: 'analytics.metricInquiry', color: '#BE4A38', width: 1.5 },
  { key: 'deal', labelKey: 'analytics.metricDeal', color: '#948B77', width: 1.5 },
]

interface TipEntry { name?: string; value?: number | string; color?: string }

function TrendTooltip({ active, payload, label }: { active?: boolean; payload?: TipEntry[]; label?: string }) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="rounded-lg bg-pine-950 px-3 py-2 text-caption text-white shadow-raised">
      <p className="mb-1 font-mono text-pine-300">{label}</p>
      {payload.map((entry) => <div key={entry.name} className="flex items-center gap-1.5 py-0.5"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: entry.color }} /><span className="text-pine-200">{entry.name}</span><span className="ml-auto pl-4 font-mono font-medium">{entry.value}</span></div>)}
    </div>
  )
}

function monthBoundaries(points: TrendPoint[]): string[] {
  return points.filter((point, index) => index > 0 && point.date.slice(0, 7) !== points[index - 1]!.date.slice(0, 7)).map((point) => point.label)
}

export function TrendChart({ points, replyRate, previousReplyRate, rangeDays, loading = false, error = null }: { points: TrendPoint[] | null; replyRate: number | null; previousReplyRate: number | null; rangeDays: number; loading?: boolean; error?: string | null }) {
  const { t } = useLanguage()
  const [activeKeys, setActiveKeys] = useState<MetricKey[]>(['reached', 'opened', 'replied', 'inquiry'])
  if (loading) return <AnalyticsLoading />
  if (error) return <AnalyticsUnavailable message={error} />
  if (!points) return null
  if (points.length === 0) return <p className="py-12 text-center text-body-sm text-sand-500">{t('cx-analytics.noTrendEvents', { days: rangeDays })}</p>
  /*
    只有一天有数据时，别去画那张"折线图"。

    这个组件按设计不补零也不插值（见 analytics.growthTrendTip），所以 30 天里只有一天有事件
    时，数据是诚实的——但 Recharts 拿单个点画不出线，渲染出来是几个孤立圆点加一整片空白，
    看着就像图表坏了。用户的第一反应是"这功能有问题"，而不是"这段时间没业务"，
    而那句解释还藏在标题旁边要 hover 才出来的问号里。
    诚实的数据配上让人误解的呈现，损失的是对整个系统的信任，比慢更伤。

    所以单点时改成一句直述：哪一天、各指标多少。信息量比那张图更大，也不会被误读成故障。
  */
  const toggle = (key: MetricKey) => setActiveKeys((prev) => prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key])
  const delta = replyRate !== null && previousReplyRate !== null ? replyRate - previousReplyRate : null

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="inline-flex items-center gap-1.5 text-h3 text-sand-900">{t('cx-analytics.growthTrend', { days: rangeDays })}<InfoTip text={t('analytics.growthTrendTip')} /></h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded bg-success-bg px-1.5 py-0.5 text-caption font-medium text-success"><TrendingUp size={11} />{t('analytics.replyRate')} {replyRate === null ? '—' : `${replyRate.toFixed(1)}%`} {delta === null ? '' : `${delta >= 0 ? '↑' : '↓'}${Math.abs(delta).toFixed(1)}pt`}</span>
          <span className="mx-1 h-4 w-px bg-sand-200" />
          {METRICS.map((metric) => {
            const on = activeKeys.includes(metric.key)
            return <button key={metric.key} type="button" onClick={() => toggle(metric.key)} className={cn('inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-medium transition-all duration-fast', on ? 'border-transparent text-white' : 'border-sand-200 bg-white text-sand-500 hover:border-sand-300')} style={on ? { backgroundColor: metric.color } : undefined}><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: on ? '#ffffff' : metric.color }} />{t(metric.labelKey)}</button>
          })}
        </div>
      </div>
      {/*
        只有一天有数据时不画那张"折线图"。

        本组件按设计不补零也不插值（见 analytics.growthTrendTip），所以 30 天里只有一天有事件
        时数据是诚实的——但 Recharts 拿单个点画不出线，渲染出来是几个孤立圆点加一整片空白，
        看着就像图表坏了。用户第一反应是"这功能有问题"而不是"这段时间没业务"，
        而那句解释还藏在标题旁要 hover 才出来的问号里。诚实的数据配上会被误读的呈现，
        损失的是对系统的信任，比慢更伤。所以改成直述：哪一天、各指标多少。

        标题行**保留在分支之外**：时间范围与那个解释性问号在任何状态下都不该消失，
        否则用户连"这是什么图、看的哪段时间"都失去了参照。
      */}
      {points.length === 1 ? (
        <div className="py-10 text-center">
          <p className="text-body-sm text-sand-600">{t('cx-analytics.singleDayTrend', { date: points[0]!.label, days: rangeDays })}</p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            {METRICS.map((metric) => (
              <span key={metric.key} className="inline-flex items-center gap-1.5 text-caption text-sand-600">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: metric.color }} />
                {t(metric.labelKey)}
                <span className="font-medium text-sand-900">{(points[0] as unknown as Record<string, number>)[metric.key] ?? 0}</span>
              </span>
            ))}
          </div>
        </div>
      ) : (
      <div className="h-[300px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points as unknown as Record<string, unknown>[]} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
            <defs><linearGradient id="trendFillReached" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#265947" stopOpacity={0.22} /><stop offset="100%" stopColor="#265947" stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
            <XAxis dataKey="label" interval={Math.max(Math.floor(points.length / 7) - 1, 0)} tick={{ fontSize: 12, fill: '#948B77' }} tickLine={false} axisLine={false} tickMargin={8} />
            <YAxis hide domain={[0, 'auto']} />
            <Tooltip content={<TrendTooltip />} cursor={{ stroke: '#B5AC99', strokeDasharray: '4 4' }} />
            {monthBoundaries(points).map((label) => <ReferenceLine key={label} x={label} stroke="#D6CFC0" strokeDasharray="4 4" />)}
            {METRICS.filter((metric) => activeKeys.includes(metric.key)).map((metric, index) => <Area key={metric.key} type="monotone" dataKey={metric.key} name={t(metric.labelKey)} stroke={metric.color} strokeWidth={metric.width} fill={metric.gradient ? 'url(#trendFillReached)' : 'transparent'} dot={false} activeDot={{ r: 3.5, strokeWidth: 0 }} isAnimationActive animationDuration={900} animationBegin={index * 150} />)}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      )}
    </div>
  )
}
