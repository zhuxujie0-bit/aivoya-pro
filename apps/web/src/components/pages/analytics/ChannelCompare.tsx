import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChannelIcon } from '@/components/shared'
import { formatAnalyticsNumber } from '@/lib/analytics/client'
import { AnalyticsLoading, AnalyticsUnavailable } from './AnalyticsBlockState'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

export interface AnalyticsChannel {
  key: 'email' | 'linkedin' | 'whatsapp'
  name: string
  color: string
  reached: number
  opened: number
  replied: number
  inquiry: number
  openRate: number | null
  replyRate: number | null
  inquiryRate: number | null
  firstResponseMinutes: number | null
  costPerInquiry: number | null
}

interface MetricGroup {
  metric: TranslationKey
  email: number
  linkedin: number
  whatsapp: number
}

interface TipEntry { name?: string; value?: number | string; color?: string }

function BarTooltip({ active, payload, label }: { active?: boolean; payload?: TipEntry[]; label?: string }) {
  const { t } = useLanguage()
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="rounded-lg bg-pine-950 px-3 py-2 text-caption text-white shadow-raised">
      <p className="mb-1 font-medium">{label ? t(label) : label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-1.5 py-0.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-pine-200">{entry.name}</span>
          <span className="ml-auto pl-4 font-mono font-medium">{entry.value}%</span>
        </div>
      ))}
    </div>
  )
}

function formatMinutes(value: number | null): string {
  if (value === null) return '—'
  if (value < 60) return `${Math.round(value)}min`
  return `${(value / 60).toFixed(1)}h`
}

export function ChannelCompare({ channels, loading = false, error = null }: { channels: AnalyticsChannel[] | null; loading?: boolean; error?: string | null }) {
  const { t } = useLanguage()
  const [hoverGroup, setHoverGroup] = useState<number | null>(null)
  if (loading) return <AnalyticsLoading />
  if (error) return <AnalyticsUnavailable message={error} />
  if (!channels) return null
  if (channels.every((channel) => channel.reached === 0 && channel.opened === 0 && channel.replied === 0 && channel.inquiry === 0)) {
    return <p className="py-10 text-center text-body-sm text-sand-500">{t('analytics.noChannelActivity')}</p>
  }

  const metricGroups: MetricGroup[] = [
    { metric: 'analytics.metricOpenRate', ...Object.fromEntries(channels.map((channel) => [channel.key, channel.openRate ?? 0])) } as MetricGroup,
    { metric: 'analytics.metricReplyRate', ...Object.fromEntries(channels.map((channel) => [channel.key, channel.replyRate ?? 0])) } as MetricGroup,
    { metric: 'analytics.metricInquiryRate', ...Object.fromEntries(channels.map((channel) => [channel.key, channel.inquiryRate ?? 0])) } as MetricGroup,
  ]

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={metricGroups as unknown as Record<string, unknown>[]}
              margin={{ top: 8, right: 8, bottom: 0, left: -22 }}
              barCategoryGap="30%"
              onMouseMove={(state) => {
                const idx = (state as { activeTooltipIndex?: number | string })?.activeTooltipIndex
                setHoverGroup(typeof idx === 'number' ? idx : null)
              }}
              onMouseLeave={() => setHoverGroup(null)}
            >
              <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
              <XAxis dataKey="metric" tickFormatter={(key) => t(String(key))} tick={{ fontSize: 12, fill: '#948B77' }} tickLine={false} axisLine={false} tickMargin={8} />
              <YAxis hide domain={[0, 100]} />
              <Tooltip content={<BarTooltip />} cursor={{ fill: 'rgba(243,240,232,0.6)' }} />
              {channels.map((channel, i) => (
                <Bar key={channel.key} dataKey={channel.key} name={channel.name} fill={channel.color} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive animationDuration={600} animationBegin={i * 80}>
                  {metricGroups.map((group, groupIndex) => <Cell key={group.metric} fillOpacity={hoverGroup === null || hoverGroup === groupIndex ? 1 : 0.4} className="transition-opacity duration-fast" />)}
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex items-center justify-center gap-5">
          {channels.map((channel) => (
            <span key={channel.key} className="inline-flex items-center gap-1.5 text-caption text-sand-600">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: channel.color }} />
              {channel.name}
            </span>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto lg:col-span-2">
        <table className="w-full border-collapse text-left">
          <thead><tr className="bg-sand-100">
            <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">{t('analytics.headerChannel')}</th>
            <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerOpenRate')}</th>
            <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerReplyRate')}</th>
            <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.metricInquiryRate')}</th>
            <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerFirstResponse')}</th>
            <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerCostPerInquiry')}</th>
          </tr></thead>
          <tbody>{channels.map((channel) => (
            <tr key={channel.key} className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100">
              <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5 text-body-sm font-medium text-sand-800"><ChannelIcon channel={channel.key} size={14} />{channel.name}</span></td>
              <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{channel.openRate === null ? '—' : `${channel.openRate.toFixed(1)}%`}</td>
              <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{channel.replyRate === null ? '—' : `${channel.replyRate.toFixed(1)}%`}</td>
              <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{channel.inquiryRate === null ? '—' : `${channel.inquiryRate.toFixed(1)}%`}</td>
              <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{formatMinutes(channel.firstResponseMinutes)}</td>
              <td className="px-3 py-2.5 text-right font-mono text-body-sm font-medium text-sand-400">{channel.costPerInquiry === null ? t('analytics.noCostSource') : `$${formatAnalyticsNumber(channel.costPerInquiry)}`}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="mt-3 rounded-lg bg-sand-100 px-3.5 py-3 text-caption leading-relaxed text-sand-600">{t('cx-analytics.channelRateNote')}</p>
      </div>
    </div>
  )
}
