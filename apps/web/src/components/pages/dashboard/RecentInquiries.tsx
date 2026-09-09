import { localErrorMessage } from '@/i18n/local-error'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Inbox } from 'lucide-react'
import { ChannelIcon } from '@/components/shared'
import { Skeleton } from '@/components/ui/skeleton'
import type { ChannelKey } from '@/data/mock'
import { listLiveConversations, type LiveConversationDto } from '@/lib/email/inbox-client'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey, type TranslationVars } from '@/i18n/types'

/** 销售分类 → 中文标签（诚实对齐真实 salesCategory 字段；缺失按「待判断」）。 */
const CATEGORY_LABEL: Record<string, { label: string; className: string }> = {
  customer_buyer: { label: originalText('客户'), className: 'bg-success-bg text-success' },
  qualified_prospect: { label: originalText('优质潜客'), className: 'bg-pine-100 text-pine-700' },
  uncertain: { label: originalText('待判断'), className: 'bg-amber-100 text-amber-600' },
}

const CHANNEL_LABEL: Record<string, string> = {
  email: 'Email',
  linkedin: 'LinkedIn',
  whatsapp: 'WhatsApp',
}

const HEADERS = [
  { key: 'customer', labelKey: 'dashboard.inquiryHeaderCustomer' },
  { key: 'channel', labelKey: 'dashboard.inquiryHeaderChannel' },
  { key: 'intent', labelKey: 'dashboard.inquiryHeaderIntent' },
  { key: 'summary', labelKey: 'dashboard.inquiryHeaderSummary' },
  { key: 'time', labelKey: 'dashboard.inquiryHeaderTime' },
  { key: 'category', labelKey: 'dashboard.inquiryHeaderCategory' },
] as const

const INTENT_LABEL_KEYS: Partial<Record<LiveConversationDto['intent'], string>> = {
  询盘: 'dashboard.inquiryIntentInquiry',
  要资料: 'dashboard.inquiryIntentRequestInfo',
  约会议: 'dashboard.inquiryIntentScheduleMeeting',
  砍价: 'dashboard.inquiryIntentNegotiatePrice',
  一般沟通: 'dashboard.inquiryIntentGeneralCommunication',
  投诉: 'dashboard.inquiryIntentComplaint',
}

const CATEGORY_LABEL_KEYS: Record<string, string> = {
  customer_buyer: 'dashboard.inquiryCategoryCustomer',
  qualified_prospect: 'dashboard.inquiryCategoryQualifiedProspect',
  uncertain: 'dashboard.inquiryCategoryUncertain',
}

type Translate = (key: TranslationKey, vars?: TranslationVars) => string
const MAX_ROWS = 5

/** 工作台最近询盘的一行（全部来自真实会话字段，无「意向产品」等无来源列）。 */
export interface RecentInquiryRow {
  id: string
  company: string
  country: string
  channel: ChannelKey
  channelLabel: string
  intent: string
  summary: string
  time: string
  categoryLabel: string
  categoryClass: string
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前，超过 7 天回落到日期。 */
export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const diffMs = now - then
  if (diffMs < 0) return originalText('刚刚')
  const min = Math.floor(diffMs / 60000)
  if (min < 1) return originalText('刚刚')
  if (min < 60) return `${min} ${originalText('分钟前')}`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours} ${originalText('小时前')}`
  const days = Math.floor(hours / 24)
  if (days <= 7) return `${days} ${originalText('天前')}`
  return new Date(then).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/** 把真实会话映射为最近询盘行（纯函数，便于单测）。 */
export function mapConversationToRow(dto: LiveConversationDto, now: number = Date.now()): RecentInquiryRow {
  const channel = (dto.channel ?? 'email') as ChannelKey
  const category = dto.salesCategory && Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, dto.salesCategory)
    ? CATEGORY_LABEL[dto.salesCategory]
    : undefined
  const fallback = CATEGORY_LABEL.uncertain
  return {
    id: dto.id,
    company: dto.customerCompany ?? dto.customer?.company ?? dto.customerName ?? originalText('未知客户'),
    country: dto.customer?.country ?? '',
    channel,
    channelLabel: CHANNEL_LABEL[channel] ?? channel,
    intent: dto.intent,
    summary: dto.preview || dto.subject || '',
    time: formatRelativeTime(dto.lastMessageAt, now),
    categoryLabel: (category ?? fallback).label,
    categoryClass: (category ?? fallback).className,
  }
}

function formatLocalizedRelativeTime(
  iso: string,
  now: number,
  t: Translate,
  date: (value: Date | number, options?: Intl.DateTimeFormatOptions) => string,
): string {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const diffMs = now - then
  if (diffMs < 0) return t('dashboard.timeJustNow')
  const min = Math.floor(diffMs / 60000)
  if (min < 1) return t('dashboard.timeJustNow')
  if (min < 60) return t(min === 1 ? 'dashboard.timeOneMinuteAgo' : 'dashboard.timeMinutesAgo', { count: min })
  const hours = Math.floor(min / 60)
  if (hours < 24) return t(hours === 1 ? 'dashboard.timeOneHourAgo' : 'dashboard.timeHoursAgo', { count: hours })
  const days = Math.floor(hours / 24)
  if (days <= 7) return t(days === 1 ? 'dashboard.timeOneDayAgo' : 'dashboard.timeDaysAgo', { count: days })
  return date(then, { month: 'numeric', day: 'numeric' })
}

function mapConversationToLocalizedRow(
  dto: LiveConversationDto,
  now: number,
  t: Translate,
  date: (value: Date | number, options?: Intl.DateTimeFormatOptions) => string,
): RecentInquiryRow {
  const row = mapConversationToRow(dto, now)
  const category = dto.salesCategory ?? 'uncertain'
  const intentLabelKey = INTENT_LABEL_KEYS[dto.intent]
  const categoryLabelKey = CATEGORY_LABEL_KEYS[category]
  return {
    ...row,
    company: dto.customerCompany ?? dto.customer?.company ?? dto.customerName ?? t('dashboard.unknownCustomer'),
    intent: typeof intentLabelKey === 'string' ? t(intentLabelKey) : dto.intent,
    time: formatLocalizedRelativeTime(dto.lastMessageAt, now, t, date),
    categoryLabel: typeof categoryLabelKey === 'string' ? t(categoryLabelKey) : t('dashboard.inquiryCategoryUncertain'),
  }
}

interface InquiriesState {
  loading: boolean
  conversations: LiveConversationDto[]
  asOf: number
  failed: boolean
  error: { message?: string } | null
}

/** 最近询盘迷你表格（design.md §7.8）：接真实 all_valid 会话，取最新 5 条，无 mock 兜底。 */
export function RecentInquiries() {
  const navigate = useNavigate()
  const { t, date } = useLanguage()
  const [state, setState] = useState<InquiriesState>({ loading: true, conversations: [], asOf: 0, failed: false, error: null })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    void (async () => {
      const result = await listLiveConversations({ category: 'all_valid' })
      if (!mountedRef.current) return
      if (!result.ok) {
        setState({ loading: false, conversations: [], asOf: Date.now(), failed: true, error: result.error ?? null })
        return
      }
      const now = Date.now()
      const conversations = [...result.conversations]
        .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime())
        .slice(0, MAX_ROWS)
      setState({ loading: false, conversations, asOf: now, failed: false, error: null })
    })()
    return () => {
      mountedRef.current = false
    }
  }, [])

  const rows = state.conversations.map((conversation) => mapConversationToLocalizedRow(conversation, state.asOf, t, date))

  if (state.loading) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead>
            <tr className="bg-sand-100">
              {HEADERS.map((header) => (
                <th
                  key={header.key}
                  className={cn(
                    'px-4 py-2.5 text-caption font-medium text-sand-600 first:pl-5 last:pr-5',
                    header.key === 'category' && 'text-right',
                  )}
                >
                  {t(header.labelKey)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2, 3, 4].map((i) => (
              <tr key={i} className="border-b border-sand-200 last:border-0">
                {HEADERS.map((header, j) => (
                  <td key={header.key} className={cn('h-[52px] px-4 first:pl-5 last:pr-5', header.key === 'category' && 'text-right')}>
                    <Skeleton className={cn('h-4', j === 0 ? 'w-32' : j === 3 ? 'w-40' : 'w-16', header.key === 'category' && 'ml-auto w-16')} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  if (state.failed) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-sand-300 bg-white px-6 py-10 text-center">
        <Inbox size={22} className="text-sand-400" />
        <p className="text-body-sm font-medium text-sand-800">{t('dashboard.inquiryServiceUnavailable')}</p>
        <p className="text-caption text-sand-500">{localErrorMessage(state.error, t) ?? t('dashboard.inquiryServiceUnavailableDescription')}</p>
      </div>
    )
  }

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-sand-300 bg-white px-6 py-10 text-center">
        <Inbox size={22} className="text-sand-400" />
        <p className="text-body-sm font-medium text-sand-800">{t('dashboard.recentInquiriesEmpty')}</p>
        <p className="text-caption text-sand-500">{t('dashboard.recentInquiriesEmptyDescription')}</p>
      </div>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-left">
        <thead>
          <tr className="bg-sand-100">
            {HEADERS.map((header) => (
              <th
                key={header.key}
                className={cn(
                  'px-4 py-2.5 text-caption font-medium text-sand-600 first:pl-5 last:pr-5',
                  header.key === 'category' && 'text-right',
                )}
              >
                {t(header.labelKey)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((q, i) => (
            <motion.tr
              key={q.id}
              initial={{ opacity: 0, y: 8 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 0.3, delay: i * 0.05, ease: [0.16, 1, 0.3, 1] }}
              onClick={() => navigate('/inbox')}
              className="cursor-pointer border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100"
            >
              <td className="h-[52px] px-4 pl-5">
                <p className="text-body-sm font-semibold text-sand-900">{q.company}</p>
                {q.country && <p className="text-caption text-sand-500">{q.country}</p>}
              </td>
              <td className="px-4">
                <span className="inline-flex items-center gap-1.5 text-body-sm text-sand-700">
                  <ChannelIcon channel={q.channel} size={14} />
                  {q.channelLabel}
                </span>
              </td>
              <td className="max-w-[160px] truncate px-4 text-body-sm text-sand-800">{q.intent}</td>
              <td className="max-w-[240px] truncate px-4 text-caption text-sand-600" title={q.summary}>
                {q.summary}
              </td>
              <td className="whitespace-nowrap px-4 text-caption text-sand-500">{q.time}</td>
              <td className="px-4 pr-5 text-right">
                <motion.span
                  initial={{ scale: 0.8, opacity: 0 }}
                  whileInView={{ scale: 1, opacity: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.3, delay: 0.15 + i * 0.05, ease: [0.34, 1.56, 0.64, 1] }}
                  className={cn('inline-block rounded-full px-2 py-0.5 text-caption font-medium', q.categoryClass)}
                >
                  {q.categoryLabel}
                </motion.span>
              </td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
