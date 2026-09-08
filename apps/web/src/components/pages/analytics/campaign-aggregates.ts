import type { CampaignDto } from '@/lib/campaigns/client'
import { originalText } from '@/i18n/types'

/** 无真实来源时的占位标签（诚实标注，不编造数值）。 */
// Legacy exported default retained for non-localized callers; analytics UI translates its own placeholder.
export const NO_DATA_LABEL = originalText('数据接入中')

/** 单个活动的效果拆解行（真实数据驱动）。 */
export interface CampaignBreakdownRow {
  id: string
  name: string
  channel: string
  status: CampaignDto['status']
  statusLabel: string
  sent: number
  replied: number
  bounced: number
  /** 回复率（如 '18.6%'），无发送量时为 null。 */
  replyRate: string | null
  /** 退信率（如 '1.2%'），无发送量时为 null。 */
  bounceRate: string | null
  /** 打开率：追踪未接入时为 null（UI 显示占位标签）。 */
  openRate: string | null
}

/** 活动效果的实时聚合（由 listCampaigns() 派生）。 */
export interface CampaignAggregates {
  /** 活动总数。 */
  campaignCount: number
  /** 进行中（running）活动数。 */
  activeCount: number
  /** 累计发送量（Σ sent）。 */
  totalSent: number
  /** 累计回复数（Σ replied）。 */
  totalReplied: number
  /** 累计退信数（Σ bounced）。 */
  totalBounced: number
  /** 平均回复率 = Σreplied / Σsent（'18.6%'），无发送量时为 null。 */
  avgReplyRate: string | null
  /** 平均退信率 = Σbounced / Σsent（'1.2%'），无发送量时为 null。 */
  avgBounceRate: string | null
  /** 打开率：追踪尚未接入，恒为 null（UI 显示占位标签）。 */
  avgOpenRate: string | null
  /** 逐活动拆解（按发送量降序）。 */
  breakdown: CampaignBreakdownRow[]
}

/** sent>0 ? round(100*metric/sent,1)+'%' : null（对齐后端 deriveRate 口径）。 */
export function formatRate(metric: number, sent: number): string | null {
  if (sent <= 0) return null
  return `${Math.round(((100 * metric) / sent) * 10) / 10}%`
}

/** 将后端速率字符串（'18.6%'）解析为数值；无法解析时返回 null。 */
export function parseRate(rate: string | null | undefined): number | null {
  if (!rate) return null
  const n = Number.parseFloat(rate)
  return Number.isFinite(n) ? n : null
}

/**
 * 由 CampaignDto[] 派生实时聚合。
 * 平均率按总量口径（Σmetric / Σsent）计算，而非逐活动百分比再平均，避免小样本偏差。
 * 打开率无真实来源（像素/回调未接入），恒为 null。
 */
export function aggregateCampaigns(campaigns: readonly CampaignDto[]): CampaignAggregates {
  let totalSent = 0
  let totalReplied = 0
  let totalBounced = 0
  let activeCount = 0

  for (const c of campaigns) {
    totalSent += c.metrics.sent
    totalReplied += c.metrics.replied
    totalBounced += c.metrics.bounced
    if (c.status === 'running') activeCount += 1
  }

  const breakdown: CampaignBreakdownRow[] = campaigns
    .map((c) => ({
      id: c.id,
      name: c.name,
      channel: c.channel,
      status: c.status,
      statusLabel: c.statusLabel,
      sent: c.metrics.sent,
      replied: c.metrics.replied,
      bounced: c.metrics.bounced,
      replyRate: c.metrics.replyRate,
      bounceRate: c.metrics.bounceRate,
      openRate: c.metrics.openRate,
    }))
    .sort((a, b) => b.sent - a.sent)

  return {
    campaignCount: campaigns.length,
    activeCount,
    totalSent,
    totalReplied,
    totalBounced,
    avgReplyRate: formatRate(totalReplied, totalSent),
    avgBounceRate: formatRate(totalBounced, totalSent),
    avgOpenRate: null,
    breakdown,
  }
}
