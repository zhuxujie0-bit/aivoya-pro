import { useEffect, useState } from 'react'
import { listCampaigns, type CampaignDto } from '@/lib/campaigns/client'
import { listTask3Leads } from '@/lib/search-leads/client'

/**
 * 工作台头部 KPI 的实时数据。仅包含存在真实后端来源的指标：
 * - leadCount：线索池累计线索数（listTask3Leads）
 * - activeCampaigns：进行中的活动数（listCampaigns，status==='running'）
 * - totalSent：全部活动的触达发送总量（各活动 metrics.sent 求和）
 * - totalReplied：全部活动的回复总量（各活动 metrics.replied 求和）
 * - replyRate：totalReplied ÷ totalSent（无发送时为 null——算不出，不是 0%）
 *
 * 各来源失败时保留 null，由页面显示不可用状态；真实空结果保留为 0。
 */
export interface DashboardKpis {
  leadCount: number | null
  activeCampaigns: number | null
  totalSent: number | null
  totalReplied: number | null
  replyRate: number | null
}

export interface DashboardKpiState {
  /** 首次加载中（尚无任何真实数据） */
  loading: boolean
  /** 线索来源不可用 */
  leadsError: boolean
  /** 活动来源不可用 */
  campaignsError: boolean
  kpis: DashboardKpis
}

const EMPTY_KPIS: DashboardKpis = {
  leadCount: null,
  activeCampaigns: null,
  totalSent: null,
  totalReplied: null,
  replyRate: null,
}

export function aggregateCampaigns(campaigns: CampaignDto[]): {
  activeCampaigns: number
  totalSent: number
  totalReplied: number
  replyRate: number | null
} {
  const activeCampaigns = campaigns.filter((c) => c.status === 'running').length
  const totalSent = campaigns.reduce((sum, c) => sum + (c.metrics.sent ?? 0), 0)
  const totalReplied = campaigns.reduce((sum, c) => sum + (c.metrics.replied ?? 0), 0)
  // 一封没发时回复率算不出来（0÷0），不是 0%。补 0 会被读成「发了没人回」。
  const replyRate = totalSent > 0 ? (totalReplied / totalSent) * 100 : null
  return { activeCampaigns, totalSent, totalReplied, replyRate }
}

/** 拉取工作台头部 KPI 的实时数据（线索池 + 触达活动），带加载态与逐源降级。 */
export function useDashboardKpis(): DashboardKpiState {
  const [state, setState] = useState<DashboardKpiState>({
    loading: true,
    leadsError: false,
    campaignsError: false,
    kpis: EMPTY_KPIS,
  })

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    async function load() {
      const [leadsResult, campaignsResult] = await Promise.all([
        listTask3Leads({ signal: controller.signal }),
        listCampaigns({ signal: controller.signal }),
      ])
      if (cancelled || controller.signal.aborted) return

      const leadsError = !leadsResult.ok
      const campaignsError = !campaignsResult.ok

      const leadCount = leadsResult.ok ? leadsResult.leads.length : null
      const agg = campaignsResult.ok ? aggregateCampaigns(campaignsResult.campaigns) : null

      setState({
        loading: false,
        leadsError,
        campaignsError,
        kpis: {
          leadCount,
          activeCampaigns: agg ? agg.activeCampaigns : null,
          totalSent: agg ? agg.totalSent : null,
          totalReplied: agg ? agg.totalReplied : null,
          replyRate: agg ? agg.replyRate : null,
        },
      })
    }

    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [])

  return state
}
