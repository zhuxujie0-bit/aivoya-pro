import { forwardRef } from 'react'
import { Search, Star } from 'lucide-react'
import { motion } from 'framer-motion'
import {
  ALL_INTENTS,
  customerOf,
  getInboxPresentation,
  INTENT_META,
  type Conversation,
  type Intent,
  type LocalizedInboxText,
} from './inbox-data'
import { CompanyAvatar } from './CompanyAvatar'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const INTENT_LABEL_KEYS: Record<Intent, TranslationKey> = {
  [originalText('询盘')]: 'inbox.intentInquiry',
  [originalText('要资料')]: 'inbox.intentRequestMaterials',
  [originalText('约会议')]: 'inbox.intentBookMeeting',
  [originalText('砍价')]: 'inbox.intentNegotiation',
  [originalText('一般沟通')]: 'inbox.intentGeneral',
  [originalText('投诉')]: 'inbox.intentComplaint',
}

interface ConversationListProps {
  conversations: readonly Conversation[]
  selectedId: string | null
  onSelect: (conv: Conversation) => void
  search: string
  onSearchChange: (v: string) => void
  intent: Intent | 'all'
  onIntentChange: (v: Intent | 'all') => void
  /** 已读（被打开过）的会话 id */
  readIds: ReadonlySet<string>
  totalUnreadCount: number | null
}

/** 左栏：全渠道会话列表（inbox.md §1，宽 320px，全高滚动） */
export const ConversationList = forwardRef<HTMLInputElement, ConversationListProps>(function ConversationList(
  { conversations, selectedId, onSelect, search, onSearchChange, intent, onIntentChange, readIds, totalUnreadCount },
  searchRef,
) {
  const { t } = useLanguage()
  const unread = totalUnreadCount === null ? '—' : totalUnreadCount
  return (
    <aside className="flex w-[300px] shrink-0 flex-col border-r border-sand-200 bg-white xl:w-[320px]">
      {/* 搜索 + 意图筛选 */}
      <div className="flex flex-col gap-2 border-b border-sand-200 p-3">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sand-400" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('inbox.searchConversations')}
            className="h-9 w-full rounded-md border border-sand-300 bg-white pl-8 pr-3 text-body-sm text-sand-800 placeholder:text-sand-400 focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
          />
        </div>
        <Select value={intent} onValueChange={(v) => onIntentChange(v as Intent | 'all')}>
          <SelectTrigger className="h-8 w-full border-sand-300 text-body-sm text-sand-700">
            <SelectValue placeholder={t('inbox.intentFilter')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('inbox.allIntents')}</SelectItem>
            {ALL_INTENTS.map((it) => (
              <SelectItem key={it} value={it}>{intentLabel(it, t)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 会话项 */}
      <div data-lenis-prevent className="min-h-0 flex-1 overflow-y-auto">
        {conversations.length === 0 && (
          <p className="px-4 py-10 text-center text-caption text-sand-400">{t('inbox.noMatchingConversations')}</p>
        )}
        {conversations.map((conv, i) => {
          const customer = customerOf(conv)
          const presentation = getInboxPresentation(conv)
          const unread = readIds.has(conv.conversationId) ? 0 : conv.unread
          const active = selectedId === conv.conversationId
          const knownIntent = Object.hasOwn(INTENT_META, conv.intent)
          return (
            <motion.button
              key={conv.conversationId}
              type="button"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: Math.min(i, 9) * 0.04, ease: EASE }}
              onClick={() => onSelect(conv)}
              className={cn(
                'relative flex h-[88px] w-full cursor-pointer items-center gap-2.5 border-b border-sand-200 px-3 py-3 text-left transition-colors duration-fast',
                active ? 'bg-pine-50' : 'hover:bg-sand-100',
              )}
            >
              {active && <span className="absolute left-0 top-0 h-full w-0.5 bg-pine-600" />}
              <CompanyAvatar company={customer.company} channel={conv.channel} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn('flex items-center gap-1 truncate text-body-sm', unread > 0 ? 'font-semibold text-sand-900' : 'font-medium text-sand-800')}>
                  {conv.starred && <Star size={11} className="shrink-0 fill-amber-500 text-amber-500" aria-label={t('inbox.starConversation')} />}
                  {/* 公司名未知时整段省略，而不是补一句「未知公司」——displayName 已降级到公司名/邮箱域名，
                      再跟一个「· 未知公司」既重复又像是系统出错。 */}
                  <span className="truncate">
                    {displayText(conv.displayName, presentation?.displayName, t)}
                    {conv.companyName && conv.companyName !== conv.displayName
                      ? ` · ${displayText(conv.companyName, presentation?.companyName, t)}`
                      : ''}
                  </span>
                </span>
                <span className="truncate font-mono text-[10px] text-sand-400">{conv.customerHandle}</span>
                <span className={cn('truncate text-caption', unread > 0 ? 'text-sand-700' : 'text-sand-500')}>
                  {conv.preview}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-caption text-sand-400">{conv.time}</span>
                <span className="flex items-center gap-1">
                  <span className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none',
                    knownIntent ? INTENT_META[conv.intent as Intent].chip : 'bg-sand-100 text-sand-600',
                  )}>
                    {intentLabel(conv.intent, t)}
                  </span>
                  {unread > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[10px] font-semibold text-pine-950">
                      {unread}
                    </span>
                  )}
                </span>
              </span>
            </motion.button>
          )
        })}
      </div>

      {/* 列表 Footer：与侧边栏使用同一份服务端 counts */}
      <div className="border-t border-sand-200 px-3 py-2 text-caption text-sand-400">
        {t(
          conversations.length === 1 && totalUnreadCount === 1
            ? 'inbox.oneConversationOneUnread'
            : conversations.length === 1
              ? 'inbox.oneConversationUnreadCount'
              : totalUnreadCount === 1
                ? 'inbox.conversationCountOneUnread'
                : 'inbox.conversationUnreadCount',
          { visible: conversations.length, unread },
        )}
      </div>
    </aside>
  )
})

function intentLabel(intent: string, t: ReturnType<typeof useLanguage>['t']): string {
  return Object.hasOwn(INTENT_LABEL_KEYS, intent) ? t(INTENT_LABEL_KEYS[intent as Intent]) : intent
}

function displayText(
  source: string,
  presentation: LocalizedInboxText | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  return presentation ? t(presentation.key, presentation.vars) : source
}
