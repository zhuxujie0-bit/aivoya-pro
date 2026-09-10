import { useEffect, useRef, useState } from "react"
import { listLiveConversations } from "@/lib/email/inbox-client"
import { CAMPAIGN_REVIEWS_CHANGED_EVENT, listCampaigns } from "@/lib/campaigns/client"
import { listTask3Leads } from "@/lib/search-leads/client"
import { buildNotifications, type NotificationItem } from "@/lib/notifications/build"

/**
 * 顶栏通知的实时数据：并行拉取收件箱会话 / 触达活动 / 线索池三类真实数据，合并为通知流。
 * 单源失败仅剔除该来源，不整体失败；无数据则空态，绝不编造。
 */
export interface NotificationsState {
  loading: boolean
  items: NotificationItem[]
  unreadCount: number
  /** Unibox 全量未读消息数；请求失败或响应缺少 counts 时为 null。 */
  inboxUnreadCount: number | null
  /** 真实 pending-approval Message 数。 */
  pendingReviewCount: number
  /** 三源是否全部失败（用于展示轻错误提示）。 */
  error: boolean
}

export function countPendingCampaignReviews(campaigns: Array<{ pendingReviewCount?: number }>): number {
  return campaigns.reduce((total, campaign) => total + (campaign.pendingReviewCount ?? 0), 0)
}

export function useNotifications(): NotificationsState {
  const [state, setState] = useState<NotificationsState>({
    loading: true,
    items: [],
    unreadCount: 0,
    inboxUnreadCount: null,
    pendingReviewCount: 0,
    error: false,
  })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    void (async () => {
      const [conversations, campaigns, leads] = await Promise.all([
        listLiveConversations({ category: "all_valid" }).then(
          (r) => (r.ok ? { data: r.conversations ?? [], counts: r.counts, ok: true } : { data: [], counts: undefined, ok: false }),
          () => ({ data: [], counts: undefined, ok: false }),
        ),
        listCampaigns().then(
          (r) => (r.ok ? { data: r.campaigns, ok: true } : { data: [], ok: false }),
          () => ({ data: [], ok: false }),
        ),
        listTask3Leads().then(
          (r) => (r.ok ? { data: r.leads, ok: true } : { data: [], ok: false }),
          () => ({ data: [], ok: false }),
        ),
      ])
      if (!mountedRef.current) return

      const { items, unreadCount } = buildNotifications({
        conversations: conversations.data,
        campaigns: campaigns.data,
        leads: leads.data,
      })
      const allFailed = !conversations.ok && !campaigns.ok && !leads.ok
      const inboxUnreadCount = conversations.ok && conversations.counts
        ? conversations.counts.unreadCount
        : null
      const resolvedUnreadCount = inboxUnreadCount ?? unreadCount
      const pendingReviewCount = countPendingCampaignReviews(campaigns.data)
      setState({ loading: false, items, unreadCount: resolvedUnreadCount, inboxUnreadCount, pendingReviewCount, error: allFailed })
    })()
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    let inFlight = false
    let queued = false
    const controller = new AbortController()
    const schedule = () => { timer = window.setTimeout(refreshReviewCount, 15_000) }
    const refreshReviewCount = () => {
      if (inFlight) {
        queued = true
        return
      }
      inFlight = true
      void listCampaigns({ signal: controller.signal }).then((result) => {
        if (cancelled || !mountedRef.current || !result.ok) return
        setState((current) => ({ ...current, pendingReviewCount: countPendingCampaignReviews(result.campaigns) }))
      }).catch(() => undefined).finally(() => {
        if (!cancelled) {
          inFlight = false
          if (queued) {
            queued = false
            refreshReviewCount()
          } else {
            schedule()
          }
        }
      })
    }
    window.addEventListener(CAMPAIGN_REVIEWS_CHANGED_EVENT, refreshReviewCount)
    schedule()
    return () => {
      cancelled = true
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
      window.removeEventListener(CAMPAIGN_REVIEWS_CHANGED_EVENT, refreshReviewCount)
    }
  }, [])

  return state
}
