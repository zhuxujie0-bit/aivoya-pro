import type { Locale, TranslationKey, TranslationVars } from '@/i18n/types'
/**
 * 顶栏通知（真实经营事件流）。把已鉴权的三类真实数据——收件箱会话、线索池、触达活动——
 * 合并成一条按时间倒序的通知流，供顶栏铃铛展示。纯函数、无副作用，便于单测。
 *
 * 原则：只展示有真实来源的事件，无来源则空态，绝不编造（对齐 useDashboardKpis 注释）。
 */

import type { LiveConversationDto } from "@/lib/email/inbox-client"
import type { CampaignDto } from "@/lib/campaigns/client"

export type NotificationKind = "inquiry" | "lead" | "campaign"

export interface NotificationItem {
  id: string
  kind: NotificationKind
  title: string
  /** 事件时间（ISO），用于排序与相对时间展示。 */
  at: string
  /** 点击跳转的路由。 */
  route: string
}

type NotificationCopy = { key: TranslationKey; vars: TranslationVars; newCustomer?: boolean; intentKey?: TranslationKey }
const notificationCopies = new WeakMap<NotificationItem, NotificationCopy>()
type Translator = (key: TranslationKey, vars?: TranslationVars) => string

const INTENT_KEYS: Record<string, TranslationKey> = {
  '询盘': 'inbox.intentInquiry',
  '要资料': 'inbox.intentRequestMaterials',
  '约会议': 'inbox.intentBookMeeting',
  '砍价': 'inbox.intentNegotiation',
  '一般沟通': 'inbox.intentGeneral',
  '投诉': 'inbox.intentComplaint',
}

function withNotificationCopy(item: NotificationItem, copy: NotificationCopy): NotificationItem {
  notificationCopies.set(item, copy)
  return item
}

/** Translate only titles authored by this builder; externally supplied titles stay raw. */
export function notificationTitle(item: NotificationItem, t: Translator): string {
  const copy = notificationCopies.get(item)
  if (!copy) return item.title
  const vars = { ...copy.vars }
  if (copy.newCustomer) vars.who = t('layout.notificationNewCustomer')
  if (copy.intentKey) vars.intent = t(copy.intentKey)
  return t(copy.key, vars)
}

export interface BuildNotificationsInput {
  conversations: LiveConversationDto[]
  /** 线索池行（服务端未强类型，这里防御式解析）。 */
  leads: unknown[]
  campaigns: CampaignDto[]
}

export interface BuildNotificationsResult {
  items: NotificationItem[]
  /** 未读询盘数（铃铛红点/数字徽标的真实来源）。 */
  unreadCount: number
}

/** 各来源单独限流，避免某一类（如批量线索入池）淹没整条流。 */
const PER_SOURCE = { inquiry: 4, lead: 3, campaign: 3 } as const
const TOTAL_LIMIT = 6

export function buildNotifications(input: BuildNotificationsInput): BuildNotificationsResult {
  const inquiries = buildInquiryItems(input.conversations)
  const leadItems = buildLeadItems(input.leads)
  const campaignItems = buildCampaignItems(input.campaigns)

  const items = [...inquiries.items, ...leadItems, ...campaignItems]
    .sort((a, b) => timeOf(b.at) - timeOf(a.at))
    .slice(0, TOTAL_LIMIT)

  return { items, unreadCount: inquiries.unreadCount }
}

function buildInquiryItems(conversations: LiveConversationDto[]): { items: NotificationItem[]; unreadCount: number } {
  const unread = conversations.filter((c) => (c.unread ?? 0) > 0)
  const unreadCount = unread.reduce((total, conversation) => total + (conversation.unread ?? 0), 0)
  const items = [...unread]
    .sort((a, b) => timeOf(b.lastMessageAt) - timeOf(a.lastMessageAt))
    .slice(0, PER_SOURCE.inquiry)
    .map<NotificationItem>((c) => {
      const who = c.customerCompany || c.customer?.company || c.customerName || "新客户"
      return withNotificationCopy({
        id: `inquiry-${c.id}`,
        kind: "inquiry",
        title: `收到来自 ${who} 的新询盘 · ${c.intent}`,
        at: c.lastMessageAt,
        route: "/inbox",
      }, {
        key: 'layout.notificationInquiry', vars: { who, intent: c.intent },
        newCustomer: !(c.customerCompany || c.customer?.company || c.customerName),
        intentKey: Object.hasOwn(INTENT_KEYS, c.intent) ? INTENT_KEYS[c.intent] : undefined,
      })
    })
  return { items, unreadCount }
}

function buildLeadItems(leads: unknown[]): NotificationItem[] {
  const rows: Array<{ id: string; company: string; country: string; at: string }> = []
  for (const raw of leads) {
    if (!isRecord(raw)) continue
    const at = str(raw.createdAt)
    const company = isRecord(raw.company) ? str(raw.company.name) : undefined
    if (!at || !company) continue
    const id = str(raw.id) ?? `${company}-${at}`
    const country = (isRecord(raw.company) ? str(raw.company.country) : undefined) ?? ""
    rows.push({ id, company, country, at })
  }
  return rows
    .sort((a, b) => timeOf(b.at) - timeOf(a.at))
    .slice(0, PER_SOURCE.lead)
    .map<NotificationItem>((r) => withNotificationCopy({
      id: `lead-${r.id}`,
      kind: "lead",
      title: r.country ? `客户库新增 ${r.company}（${r.country}）` : `客户库新增 ${r.company}`,
      at: r.at,
      route: "/leads",
    }, {
      key: r.country ? 'layout.notificationLeadCountry' : 'layout.notificationLead',
      vars: { company: r.company, country: r.country },
    }))
}

function buildCampaignItems(campaigns: CampaignDto[]): NotificationItem[] {
  return [...campaigns]
    .filter((c) => Boolean(c?.createdAt))
    .sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt))
    .slice(0, PER_SOURCE.campaign)
    .map<NotificationItem>((c) => {
      const sent = c.metrics?.sent ?? 0
      const active = c.status === "running" || c.status === "done"
      const title = active && sent > 0
        ? `开发任务「${c.name}」已发送 ${sent} 封`
        : `开发任务「${c.name}」已创建`
      return withNotificationCopy({ id: `campaign-${c.id}`, kind: "campaign", title, at: c.createdAt, route: "/campaigns" }, {
        key: active && sent > 0
          ? sent === 1 ? 'layout.notificationCampaignSentOne' : 'layout.notificationCampaignSent'
          : 'layout.notificationCampaignCreated',
        vars: { name: c.name, count: sent },
      })
    })
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前，超过 7 天回落到日期。 */
export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const then = timeOf(iso)
  if (!Number.isFinite(then)) return ""
  const diffMs = now - then
  if (diffMs < 60000) return "刚刚"
  const min = Math.floor(diffMs / 60000)
  if (min < 60) return `${min} 分钟前`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days <= 7) return `${days} 天前`
  return new Date(then).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })
}

/** Locale-aware display, separate from the original exported Chinese formatter. */
export function formatNotificationRelativeTime(iso: string, t: Translator, locale: Locale, now = Date.now()): string {
  const then = timeOf(iso)
  if (!Number.isFinite(then)) return ''
  const diffMs = now - then
  if (diffMs < 60000) return t('layout.notificationJustNow')
  const min = Math.floor(diffMs / 60000)
  if (min < 60) return t(min === 1 ? 'layout.notificationMinuteAgo' : 'layout.notificationMinutesAgo', { count: min })
  const hours = Math.floor(min / 60)
  if (hours < 24) return t(hours === 1 ? 'layout.notificationHourAgo' : 'layout.notificationHoursAgo', { count: hours })
  const days = Math.floor(hours / 24)
  if (days <= 7) return t(days === 1 ? 'layout.notificationDayAgo' : 'layout.notificationDaysAgo', { count: days })
  return new Date(then).toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric' })
}

function timeOf(iso: string): number {
  return new Date(iso).getTime()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}
