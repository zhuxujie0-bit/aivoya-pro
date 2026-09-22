import { useEffect, useState } from 'react'
import { listCampaigns, type CampaignDto } from '@/lib/campaigns/client'
import { listTask3LeadPage } from '@/components/pages/leads/lead-page-client'
import { buildLeadPageQuery } from '@/components/pages/leads/pagination'
import { readResourceCache, writeResourceCache } from '@/lib/cache/resource-cache'

const DASHBOARD_KPI_CACHE_KEY = 'dashboard:kpis'

/**
 * 工作台头部 KPI 的实时数据。仅包含存在真实后端来源的指标：
 * - leadCount：客户库累计客户数（取 /leads/page 的分页总数，只回一页）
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
  // 切回工作台时先把上次算好的 KPI 铺上去，四张卡不再空着转圈等两个请求回来
  // （云端单次往返实测 1.1–2.0 秒）。见 lib/cache/resource-cache.ts。
  const [state, setState] = useState<DashboardKpiState>(() => (
    readResourceCache<DashboardKpiState>(DASHBOARD_KPI_CACHE_KEY)?.value ?? {
      loading: true,
      leadsError: false,
      campaignsError: false,
      kpis: EMPTY_KPIS,
    }
  ))

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    // 两个来源各自落地，谁先回来谁先出数：原来共用一个 loading，
    // 四张卡必须等两个请求都完成才一起显示，慢的那个把快的一起拖住。
    // 首屏 loading 只在「两边都还没回来」时为真。
    let leadsSettled = false
    let campaignsSettled = false
    const settle = () => {
      if (leadsSettled || campaignsSettled) {
        setState((prev) => ({ ...prev, loading: false }))
      }
    }

    async function loadLeadCount() {
      // 只为拿一个总数，原来却把整个客户库列表拉回来再数 length——生产两万多条，
      // 这是首屏最慢的一步。分页接口本身就返回 total（客户库页脚用的就是它），
      // 取最小一页即可。
      const result = await listTask3LeadPage(
        buildLeadPageQuery({
          page: 1,
          pageSize: 20,
          search: '',
          tab: 'pool',
          view: 'square',
          countries: new Set<string>(),
          stages: new Set<string>(),
          sources: new Set<string>(),
          verifReq: new Set<number>(),
          scoreBand: 'all',
          sort: 'recent',
          dir: 'desc',
        }),
        { signal: controller.signal },
      )
      if (cancelled || controller.signal.aborted) return
      leadsSettled = true
      const total = result.ok ? result.page?.total ?? null : null
      setState((prev) => ({
        ...prev,
        leadsError: !result.ok,
        kpis: { ...prev.kpis, leadCount: total },
      }))
      settle()
    }

    async function loadCampaigns() {
      const campaignsResult = await listCampaigns({ signal: controller.signal })
      if (cancelled || controller.signal.aborted) return
      campaignsSettled = true
      const agg = campaignsResult.ok ? aggregateCampaigns(campaignsResult.campaigns) : null
      setState((prev) => ({
        ...prev,
        campaignsError: !campaignsResult.ok,
        kpis: {
          ...prev.kpis,
          activeCampaigns: agg ? agg.activeCampaigns : null,
          totalSent: agg ? agg.totalSent : null,
          totalReplied: agg ? agg.totalReplied : null,
          replyRate: agg ? agg.replyRate : null,
        },
      }))
      settle()
    }

    async function load() {
      await Promise.all([loadLeadCount(), loadCampaigns()])
      if (cancelled || controller.signal.aborted) return
      // 两边都落地之后整份存起来。存的是最终状态而不是两个半成品，
      // 回放时不必再复现"谁先回来"的时序。
      setState((prev) => {
        writeResourceCache(DASHBOARD_KPI_CACHE_KEY, { ...prev, loading: false })
        return prev
      })
    }

    // 仍在新鲜期内就不再打扰后端——首帧已经用缓存铺好了。
    if (readResourceCache<DashboardKpiState>(DASHBOARD_KPI_CACHE_KEY)?.fresh) {
      return () => { cancelled = true; controller.abort() }
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [])

  return state
}
