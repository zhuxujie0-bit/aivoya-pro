import { useEffect, useState } from 'react'
import { Inbox, Loader2, MailWarning, MessageSquareReply, Send, Zap } from 'lucide-react'
import { StatCard, ChannelIcon, EmptyState } from '@/components/shared'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { listCampaigns, type CampaignDto } from '@/lib/campaigns/client'
import { aggregateCampaigns, parseRate, NO_DATA_LABEL, type CampaignAggregates } from './campaign-aggregates'
import { InfoTip } from './InfoTip'

/** 后端渠道字符串 → 已知渠道键（无法识别时退化为 email）。 */
function toChannelKey(channel: string): ChannelKey {
  return channel === 'linkedin' || channel === 'whatsapp' || channel === 'landing' ? channel : 'email'
}

/** 状态徽标配色（对齐活动列表口径）。 */
const STATUS_STYLE: Record<CampaignDto['status'], string> = {
  running: 'bg-success-bg text-success',
  paused: 'bg-warning-bg text-warning',
  done: 'bg-sand-100 text-sand-600',
  draft: 'bg-info-bg text-info',
}

/** 无真实来源的指标单元格（诚实占位，不编造数值）。 */
function MutedCell({ label }: { label: string }) {
  return <span className="text-caption text-sand-400">{label}</span>
}

interface CampaignPerformanceProps {
  /** 时间范围（天）：7 / 30 / 90。切换时会重新拉取活动数据，并按 createdAt 在前端过滤。 */
  rangeDays: number
}

/**
 * 活动效果总览（真实数据）：由 listCampaigns() 派生的 KPI 条 + 逐活动拆解表。
 * 打开率追踪尚未接入，显示占位标签而非编造数值；无活动时显示空状态。
 *
 * 时间范围切换：活动接口当前不支持按时间范围查询，因此每次切换范围都会重新拉取
 * 全量活动列表，再按活动的 createdAt 在前端过滤到所选窗口内——是真实的重新请求
 * + 真实的时间过滤，而不是纯本地 UI 状态切换。
 */
export function CampaignPerformance({ rangeDays }: CampaignPerformanceProps) {
  const [agg, setAgg] = useState<CampaignAggregates | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      setLoading(true)
      setError(null)
      const result = await listCampaigns({ signal: controller.signal })
      if (controller.signal.aborted) return
      if (result.ok) {
        const cutoff = Date.now() - rangeDays * 24 * 60 * 60 * 1000
        const scoped = result.campaigns.filter((c) => {
          const ts = Date.parse(c.createdAt)
          return Number.isFinite(ts) ? ts >= cutoff : true
        })
        setAgg(aggregateCampaigns(scoped))
      } else {
        setAgg(null)
        setError(result.error?.message ?? '无法连接活动服务，请稍后重试。')
      }
      setLoading(false)
    })()
    return () => controller.abort()
  }, [rangeDays])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-6 py-16 text-body-sm text-sand-500">
        <Loader2 size={16} className="animate-spin" />
        正在加载活动效果数据…
      </div>
    )
  }

  if (error) {
    return (
      <EmptyState
        icon={MailWarning}
        title="活动效果数据加载失败"
        description={error}
      />
    )
  }

  if (!agg || agg.campaignCount === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="暂无活动效果数据"
        description={`近 ${rangeDays} 天内没有活动记录。创建并启动多渠道触达活动后，这里将实时汇总发送量、回复率与退信率。`}
      />
    )
  }

  const replyPct = parseRate(agg.avgReplyRate)
  const bouncePct = parseRate(agg.avgBounceRate)

  return (
    <div className="flex flex-col gap-5">
      {/* KPI 条：真实聚合（总发送 / 平均回复率 / 平均退信率 / 进行中活动数） */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="累计发送" value={agg.totalSent} icon={Send} />
        <StatCard
          label="平均回复率"
          value={replyPct ?? 0}
          icon={MessageSquareReply}
          decimals={1}
          suffix={replyPct === null ? '' : '%'}
          {...(replyPct === null ? { format: () => '—' } : {})}
        />
        <StatCard
          label="平均退信率"
          value={bouncePct ?? 0}
          icon={MailWarning}
          decimals={1}
          suffix={bouncePct === null ? '' : '%'}
          {...(bouncePct === null ? { format: () => '—' } : {})}
        />
        <StatCard label="进行中活动" value={agg.activeCount} icon={Zap} deltaLabel={`共 ${agg.campaignCount} 个活动`} />
      </div>

      {/* 逐活动拆解表 */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-sand-100">
              <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">活动</th>
              <th className="px-2 py-2 text-caption font-medium text-sand-600">渠道</th>
              <th className="px-2 py-2 text-caption font-medium text-sand-600">状态</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">发送</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">回复</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">回复率</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">退信率</th>
              <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">
                <span className="inline-flex items-center gap-1">
                  打开率
                  <InfoTip text="打开追踪（像素/回调）尚未接入，暂不展示编造数值" />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {agg.breakdown.map((row) => {
              const chKey = toChannelKey(row.channel)
              return (
                <tr
                  key={row.id}
                  className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100"
                >
                  <td className="max-w-[220px] px-3 py-2.5">
                    <span className="block truncate text-body-sm font-medium text-sand-900">{row.name}</span>
                  </td>
                  <td className="px-2 py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-body-sm text-sand-800">
                      <ChannelIcon channel={chKey} size={13} />
                      {CHANNEL_MAP[chKey].label}
                    </span>
                  </td>
                  <td className="px-2 py-2.5">
                    <span className={`inline-flex rounded px-1.5 py-0.5 text-caption font-medium ${STATUS_STYLE[row.status]}`}>
                      {row.statusLabel}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{row.sent}</td>
                  <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{row.replied}</td>
                  <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">
                    {row.replyRate ?? <MutedCell label="—" />}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">
                    {row.bounceRate ?? <MutedCell label="—" />}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-body-sm text-sand-800">
                    {row.openRate ?? <MutedCell label={NO_DATA_LABEL} />}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="text-caption text-sand-500">
        数据由活动服务实时汇总（发送 / 回复 / 退信为真实计数）。平均率按总量口径计算（Σ指标 ÷ Σ发送）。
        打开率待追踪接入后展示。当前范围「近 {rangeDays} 天」按活动创建时间在前端过滤——活动服务尚未提供按时间范围查询的参数。
      </p>
    </div>
  )
}
