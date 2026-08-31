import { useEffect, useRef, useState } from "react"
import { listLiveConversations } from "@/lib/email/inbox-client"
import { listCampaigns } from "@/lib/campaigns/client"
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
  /** 三源是否全部失败（用于展示轻错误提示）。 */
  error: boolean
}

export function useNotifications(): NotificationsState {
  const [state, setState] = useState<NotificationsState>({
    loading: true,
    items: [],
    unreadCount: 0,
    error: false,
  })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    void (async () => {
      const [conversations, campaigns, leads] = await Promise.all([
        listLiveConversations({ category: "all_valid" }).then(
          (r) => (r.ok ? { data: r.conversations, ok: true } : { data: [], ok: false }),
          () => ({ data: [], ok: false }),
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
      setState({ loading: false, items, unreadCount, error: allFailed })
    })()
    return () => {
      mountedRef.current = false
    }
  }, [])

  return state
}
