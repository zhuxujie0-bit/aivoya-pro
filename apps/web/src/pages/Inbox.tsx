import { localErrorMessage } from '@/i18n/local-error'
import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { useNavigate } from 'react-router'
import { Inbox as InboxIcon, Sparkles, UserPlus } from 'lucide-react'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { ChannelIcon, EmptyState } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { Switch } from '@/components/ui/switch'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'
import {
  copyInboxPresentation,
  customerOf,
  type ChatMessage, type Conversation, type Intent,
} from '@/components/pages/inbox/inbox-data'
import { ConversationList } from '@/components/pages/inbox/ConversationList'
import { MessageThread } from '@/components/pages/inbox/MessageThread'
import { CustomerPanel } from '@/components/pages/inbox/CustomerPanel'
import { SendConfirmDialog } from '@/components/pages/inbox/SendConfirmDialog'
import { sendConversationReply } from '@/lib/email/client'
import {
  generateConversationDraft,
  listAutonomousReplyRuns,
  listLiveConversations,
  type AutonomousReplyRunDto,
  type LiveConversationCountsDto,
  setConversationState,
  translateConversationMessage,
  type ConversationUserStateDto,
} from '@/lib/email/inbox-client'
import { mapLiveConversation, preserveSelectedConversation } from '@/components/pages/inbox/live-data'
import { formatAttachmentSize, selectComposerAttachmentsWithValidation } from '@/components/pages/inbox/attachment-selection'
import type { Tone } from '@/components/pages/inbox/AiSuggestionCard'
import type { AttachmentKind, AttachmentValidationError } from '@/lib/email/attachment-rules'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]
const leaveCrmMutationUnwired = () => undefined
const ASSIGNEES = [
  originalText('李婷 · 欧洲区'),
  originalText('王磊 · 美洲区'),
  originalText('陈曦 · 亚太区'),
] as const

type SugState = 'visible' | 'collapsed' | 'sent'
type TranslationState = 'original' | 'loading' | 'translated' | 'error'
type AutonomousReplyRunsState = {
  conversationId: string | null
  status: 'idle' | 'loading' | 'success' | 'error'
  runs: AutonomousReplyRunDto[]
  error?: { message?: string }
}

function nowTime(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatMinutes(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value < 1) return '<1'
  return value % 1 === 0 ? String(value) : value.toFixed(1)
}

function replySubject(subject: string): string {
  return /^\s*re\s*:/i.test(subject) ? subject : `Re: ${subject}`
}

export default function Inbox() {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const navigate = useNavigate()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [conversationCounts, setConversationCounts] = useState<LiveConversationCountsDto | null>(null)
  const [conversationCountsError, setConversationCountsError] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [intent, setIntent] = useState<Intent | 'all'>('all')
  const [channelFilter, setChannelFilter] = useState<'all' | ChannelKey>('all')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [translationStates, setTranslationStates] = useState<Record<string, TranslationState>>({})
  const [aiMode, setAiMode] = useState(true)
  const [threads, setThreads] = useState<Record<string, ChatMessage[]>>({})
  const [sugStates, setSugStates] = useState<Record<string, SugState>>({})
  const [suggestionExpandedByConversation, setSuggestionExpandedByConversation] = useState<Record<string, boolean>>({})
  const [tones, setTones] = useState<Record<string, Tone>>({})
  const [nonces, setNonces] = useState<Record<string, number>>({})
  const [regenerating, setRegenerating] = useState(false)
  const [input, setInput] = useState('')
  const [pendingAttachments, setPendingAttachments] = useState<File[]>([])
  const [confirmText, setConfirmText] = useState<string | null>(null)
  const [sendingReply, setSendingReply] = useState(false)
  const [autonomousReplyRunsState, setAutonomousReplyRunsState] = useState<AutonomousReplyRunsState>({
    conversationId: null,
    status: 'idle',
    runs: [],
  })
  const searchRef = useRef<HTMLInputElement>(null)
  // 取数是否还在路上。只用来让定时轮询跳过这一拍，不拦手动刷新——
  // 发完回复那次刷新必须立刻发生，晚 15 秒等于消息没出现。
  const refreshInFlightRef = useRef(false)

  const refreshConversations = useCallback(async () => {
    refreshInFlightRef.current = true
    try {
      const result = await listLiveConversations()
      if (!result.ok || !result.conversations) {
        setConversationCounts(null)
        setConversationCountsError(true)
        return
      }
      const live = result.conversations.map(mapLiveConversation)
      setConversationCounts(result.counts ?? null)
      setConversationCountsError(!result.counts)
      setConversations(live)
      setThreads(Object.fromEntries(live.map((conversation) => [conversation.conversationId, [...conversation.messages]])))
      setSelectedId((current) => preserveSelectedConversation(
        current,
        live.filter((conversation) => !conversation.archived),
      ))
    } finally {
      refreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(refreshConversations)
    // 会话列表这一趟在生产上要 4 秒，而轮询间隔只有 15 秒。取数一旦慢过间隔，
    // 定时器会不停叠加新请求，把「慢」放大成「不可用」——实测过一次：
    // 后端连接池被自己排的队占满，连 campaigns 都从 0.9 秒涨到 4 秒。
    const interval = window.setInterval(() => {
      if (refreshInFlightRef.current) return
      void refreshConversations()
    }, 15_000)
    return () => {
      window.clearInterval(interval)
    }
  }, [refreshConversations])

  const selectedConv = useMemo(
    () => conversations.find((c) => c.conversationId === selectedId && !c.archived) ?? null,
    [conversations, selectedId],
  )

  const selectedConversationId = selectedConv?.conversationId ?? null

  useEffect(() => {
    if (!selectedConversationId) {
      setAutonomousReplyRunsState({ conversationId: null, status: 'idle', runs: [] })
      return
    }

    let cancelled = false
    setAutonomousReplyRunsState({ conversationId: selectedConversationId, status: 'loading', runs: [] })
    void listAutonomousReplyRuns(selectedConversationId).then((result) => {
      if (cancelled) return
      if (!result.ok || !result.runs) {
        setAutonomousReplyRunsState({
          conversationId: selectedConversationId,
          status: 'error',
          runs: [],
          error: result.error,
        })
        return
      }
      setAutonomousReplyRunsState({ conversationId: selectedConversationId, status: 'success', runs: result.runs })
    })

    return () => {
      cancelled = true
    }
  }, [selectedConversationId])

  const readIds = useMemo(
    () => new Set(conversations.filter((conversation) => conversation.read).map((conversation) => conversation.conversationId)),
    [conversations],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return conversations.filter((c) => {
      if (c.archived) return false
      const customer = customerOf(c)
      if (q && !`${customer.contact.name} ${customer.company} ${c.preview}`.toLowerCase().includes(q)) return false
      if (intent !== 'all' && c.intent !== intent) return false
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false
      if (unreadOnly && (c.unread === 0 || c.read)) return false
      return true
    })
  }, [conversations, search, intent, channelFilter, unreadOnly])

  /* '/' 聚焦搜索（inbox.md §交互补充） */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(target.tagName)) {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const selectConversation = (conv: Conversation) => {
    if (conv.conversationId !== selectedId) setPendingAttachments([])
    setSelectedId(conv.conversationId)
    if (!conv.read) void persistConversationState(conv.conversationId, { read: true })
  }

  const persistConversationState = async (
    conversationId: string,
    patch: Partial<ConversationUserStateDto>,
  ): Promise<boolean> => {
    const previous = conversations.find((conversation) => conversation.conversationId === conversationId)
    setConversations((items) => items.map((item) => item.conversationId === conversationId
      ? copyInboxPresentation(item, { ...item, ...patch })
      : item))
    const result = await setConversationState(conversationId, patch)
    if (!result.ok || !result.state) {
      if (previous) {
        setConversations((items) => items.map((item) => item.conversationId === conversationId
          ? copyInboxPresentation(item, {
              ...item,
              ...(patch.starred !== undefined ? { starred: previous.starred } : {}),
              ...(patch.read !== undefined ? { read: previous.read } : {}),
              ...(patch.archived !== undefined ? { archived: previous.archived } : {}),
            })
          : item))
      }
      toast.error(tRef.current('inbox.conversationStateNotSaved'), { description: localErrorMessage(result.error, tRef.current) ?? tRef.current('inbox.tryAgainLater') })
      return false
    }
    setConversations((items) => items.map((item) => item.conversationId === conversationId
      ? copyInboxPresentation(item, { ...item, ...result.state })
      : item))
    return true
  }

  /* ---------------- 发送流（AI 辅助开启 → 先人工授权） ---------------- */
  const doSend = async (text: string, attachments: File[] = pendingAttachments) => {
    if (!selectedConv) return
    if (sendingReply || selectedConv.canReply === false) return

    const customer = customerOf(selectedConv)
    const recipientEmail = selectedConv.customerHandle

    setSendingReply(true)
    const result = await sendConversationReply({
      conversationId: selectedConv.conversationId,
      subject: selectedConv.channel === 'email' ? replySubject(selectedConv.subject || customer.company) : selectedConv.subject ?? '',
      body: text,
      recipients: selectedConv.channel === 'email' ? [{
        ...(selectedConv.leadId ? { leadId: selectedConv.leadId } : {}),
        email: recipientEmail!,
        fullName: customer.contact.name,
        company: customer.company,
      }] : [],
      ...(attachments.length ? { attachments } : {}),
    }, {
      idempotencyKey: `reply-${selectedConv.conversationId}-${Date.now()}`,
    })
    const directSendFailed = (selectedConv.channel === 'email' || selectedConv.channel === 'linkedin')
      && (!result.summary || result.summary.sent <= 0)
    if (!result.ok || directSendFailed) {
      setSendingReply(false)
      const failureTitle = selectedConv.channel === 'email'
        ? tRef.current('inbox.emailNotSent')
        : selectedConv.channel === 'linkedin'
          ? tRef.current('inbox.linkedinMessageNotSent')
          : tRef.current('inbox.whatsappReplyNotSubmitted')
      const fallbackMessage = selectedConv.channel === 'email'
        ? tRef.current('inbox.connectBusinessEmail')
        : selectedConv.channel === 'linkedin'
          ? tRef.current('inbox.connectLinkedinAccount')
          : tRef.current('inbox.checkWhatsappConnection')
      toast.error(result.error?.code === 'conversation_recipient_missing' ? tRef.current('inbox.noUsableEmail') : failureTitle, {
        description: localErrorMessage(result.error, tRef.current) ?? fallbackMessage,
      })
      return
    }

    setInput('')
    setPendingAttachments([])
    setSugStates((s) => ({ ...s, [selectedConv.conversationId]: 'sent' }))
    setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.conversationId]: false }))
    void persistConversationState(selectedConv.conversationId, { read: true })
    setConfirmText(null)
    if (selectedConv.channel !== 'whatsapp') {
      const msg: ChatMessage = {
        id: `local-${Date.now()}`,
        from: 'me',
        time: nowTime(),
        text,
        ...(attachments.length ? { attachments: attachments.map((file) => ({
          name: file.name,
          size: formatAttachmentSize(file.size),
          mimeType: file.type || undefined,
        })) } : {}),
      }
      setThreads((t) => ({ ...t, [selectedConv.conversationId]: [...(t[selectedConv.conversationId] ?? []), msg] }))
    } else {
      await refreshConversations()
    }
    setSendingReply(false)
    toast.success(tRef.current(selectedConv.channel === 'whatsapp' ? 'inbox.whatsappReplySubmitted' : 'inbox.sent'), {
      description: tRef.current('inbox.sentViaChannelToRecipient', {
        channel: CHANNEL_MAP[selectedConv.channel].label,
        recipient: customerOf(selectedConv).contact.name,
      }),
    })
  }

  const requestSend = (text: string) => {
    if (selectedConv?.canReply === false) {
      toast.info(tRef.current('inbox.conversationCannotReply'))
      return
    }
    if (!text.trim() && pendingAttachments.length === 0) {
      toast.info(tRef.current('inbox.enterReplyOrAddAttachment'))
      return
    }
    if (aiMode) setConfirmText(text)
    else void doSend(text)
  }

  const addAttachments = (files: File[], kind: AttachmentKind) => {
    const result = selectComposerAttachmentsWithValidation(pendingAttachments, files, kind)
    if (result.error) {
      toast.error(tRef.current('inbox.cannotAddAttachment'), { description: attachmentErrorText(result.error, t) })
      return
    }
    setPendingAttachments(result.files)
  }

  const sugState: SugState = selectedConv ? (sugStates[selectedConv.conversationId] ?? 'visible') : 'collapsed'
  const suggestionExpanded = selectedConv ? (suggestionExpandedByConversation[selectedConv.conversationId] ?? false) : false
  const tone: Tone = selectedConv
    ? (tones[selectedConv.conversationId] ?? originalText('正式'))
    : originalText('正式')
  const nonce = selectedConv ? (nonces[selectedConv.conversationId] ?? 0) : 0
  const translationState = selectedConv ? (translationStates[selectedConv.conversationId] ?? 'original') : 'original'

  const toggleTranslation = async () => {
    if (!selectedConv || translationState === 'loading') return
    if (translationState === 'translated') {
      setTranslationStates((states) => ({ ...states, [selectedConv.conversationId]: 'original' }))
      return
    }
    const conversationId = selectedConv.conversationId
    const incoming = (threads[conversationId] ?? []).filter((message) => message.from === 'customer')
    const pending = incoming.filter((message) => !message.translated || message.translatedLanguage !== 'zh-CN')
    if (pending.length === 0 && incoming.length > 0) {
      setTranslationStates((states) => ({ ...states, [conversationId]: 'translated' }))
      return
    }
    setTranslationStates((states) => ({ ...states, [conversationId]: 'loading' }))
    const results = await Promise.all(pending.map(async (message) => ({
      message,
      result: await translateConversationMessage(conversationId, message.id, 'zh-CN'),
    })))
    const successful = results.filter((item) => item.result.ok && item.result.translation)
    if (successful.length) {
      const byMessage = new Map(successful.map((item) => [item.message.id, item.result.translation!]))
      setThreads((current) => ({
        ...current,
        [conversationId]: (current[conversationId] ?? []).map((message) => {
          const translation = byMessage.get(message.id)
          return translation
            ? { ...message, translated: translation.translatedText, translatedLanguage: translation.translatedLanguage }
            : message
        }),
      }))
    }
    const failure = results.find((item) => !item.result.ok || !item.result.translation)
    if (failure || incoming.length === 0) {
      setTranslationStates((states) => ({ ...states, [conversationId]: 'error' }))
      toast.error(tRef.current('inbox.translationFailed'), {
        description: localErrorMessage(failure?.result.error, tRef.current) ?? tRef.current('inbox.noTranslatableCustomerMessages'),
      })
      return
    }
    setTranslationStates((states) => ({ ...states, [conversationId]: 'translated' }))
  }

  const generateSuggestion = async (force: boolean) => {
    if (!selectedConv || regenerating) return
    if (!force && selectedConv.draft.paragraphs.length > 0) {
      setSugStates((states) => ({ ...states, [selectedConv.conversationId]: 'visible' }))
      setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.conversationId]: false }))
      setNonces((values) => ({ ...values, [selectedConv.conversationId]: (values[selectedConv.conversationId] ?? 0) + 1 }))
      return
    }

    setRegenerating(true)
    const result = await generateConversationDraft(selectedConv.conversationId)
    setRegenerating(false)
    if (!result.ok || !result.draft) {
      toast.info(tRef.current('inbox.cannotGenerateSuggestedReply'), {
        description: localErrorMessage(result.error, tRef.current) ?? tRef.current('inbox.tryAgainLater'),
      })
      return
    }

    const generated = result.draft
    setConversations((items) => items.map((item) => {
      if (item.conversationId !== selectedConv.conversationId) return item
      const updated: Conversation = {
          ...item,
          intent: generated.intent,
          language: generated.language,
          aiNote: generated.aiNote,
          draft: {
            basedOn: generated.evidence.length
              ? originalText('已验证客户与产品证据')
              : originalText('邮件上下文'),
            paragraphs: generated.paragraphs,
            evidence: generated.evidence.map((evidence) => ({
              file: evidence.providerId,
              type: 'record' as const,
              summary: evidence.claim,
              confidence: Math.round(evidence.confidence * 100),
              time: originalText('刚刚'),
            })),
          },
        }
      return copyInboxPresentation(item, updated, {
        draftBasedOn: { key: generated.evidence.length ? 'inbox.verifiedCustomerProductEvidence' : 'inbox.emailContext' },
        draftEvidenceTimes: generated.evidence.map(() => ({ key: 'inbox.justNow' })),
      })
    }))
    setSugStates((states) => ({ ...states, [selectedConv.conversationId]: 'visible' }))
    setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.conversationId]: false }))
    setNonces((values) => ({ ...values, [selectedConv.conversationId]: (values[selectedConv.conversationId] ?? 0) + 1 }))
    toast.success(tRef.current(force ? 'inbox.suggestedReplyRegenerated' : 'inbox.suggestedReplyGenerated'))
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="-mx-4 -my-6 flex h-[calc(100dvh-64px)] flex-col md:-mx-6 min-[1440px]:-mx-8"
    >
      <Toaster position="top-right" />

      {/* Section 0 — 页头信息条（56px） */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-sand-200 bg-white px-4">
        <h3 className="shrink-0 text-h3 text-sand-900">{t('inbox.unifiedInbox')}</h3>
        <p className="hidden truncate text-caption text-sand-500 lg:block">
          {t('inbox.pendingRepliesPrefix')}<span className="font-mono font-semibold text-amber-600">
            {conversationCountsError || !conversationCounts ? '—' : conversationCounts.unreadCount}
          </span>
          {t('inbox.averageFirstResponsePrefix')}<span className="font-mono font-semibold text-sand-800">
            {conversationCountsError || !conversationCounts || conversationCounts.averageFirstResponseMinutes === null
              ? '—'
              : formatMinutes(conversationCounts.averageFirstResponseMinutes)}
          </span>{conversationCounts?.averageFirstResponseMinutes !== null && !conversationCountsError && conversationCounts
            ? t(conversationCounts.averageFirstResponseMinutes === 1 ? 'inbox.oneMinuteSuffix' : 'inbox.minuteSuffix')
            : ''}
          <span className="text-sand-400">{conversationCountsError ? t('inbox.dataUnavailable') : ''}</span>
        </p>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {/* 渠道筛选图标组 */}
          <div className="flex items-center gap-0.5 rounded-md border border-sand-300 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              className={cn(
                'h-7 cursor-pointer rounded px-2 text-caption transition-colors duration-fast',
                channelFilter === 'all' ? 'bg-pine-100 font-medium text-pine-700' : 'text-sand-500 hover:text-sand-800',
              )}
            >
              {t('inbox.all')}
            </button>
            {(['email', 'linkedin', 'whatsapp'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                title={CHANNEL_MAP[ch].label}
                aria-pressed={channelFilter === ch}
                className={cn(
                  'flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors duration-fast',
                  channelFilter === ch ? 'bg-pine-100' : 'hover:bg-sand-100',
                )}
              >
                <ChannelIcon channel={ch} size={13} />
              </button>
            ))}
          </div>
          {/* 仅未读 */}
          <label className="flex cursor-pointer items-center gap-1.5 text-caption text-sand-600">
            <Switch checked={unreadOnly} onCheckedChange={setUnreadOnly} aria-label={t('inbox.unreadOnly')} />
            {t('inbox.unreadOnly')}
          </label>
          {/* 批量分配 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <UserPlus size={14} />
                {t('inbox.bulkAssign')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 rounded-lg">
              {ASSIGNEES.map((m) => (
                <DropdownMenuItem
                  key={m}
                  className="cursor-pointer"
                  onSelect={leaveCrmMutationUnwired}
                >
                  {t('inbox.assignTo', { member: m })}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* AI 辅助模式 */}
          <Button
            size="sm"
            variant={aiMode ? 'default' : 'outline'}
            className={cn(aiMode && 'bg-amber-500 text-pine-950 hover:bg-amber-400')}
            onClick={() => {
              const next = !aiMode
              setAiMode(next)
              if (selectedConv) {
                setSugStates((s) => ({ ...s, [selectedConv.conversationId]: next ? 'visible' : 'collapsed' }))
                setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.conversationId]: false }))
              }
              toast.info(t(next ? 'inbox.aiModeEnabled' : 'inbox.aiModeDisabled'), {
                description: t(next ? 'inbox.aiSuggestionsAutoDisplay' : 'inbox.noManualApprovalBeforeSend'),
              })
            }}
          >
            <Sparkles size={14} />
            {t('inbox.aiModeStatus', { status: t(aiMode ? 'inbox.on' : 'inbox.off') })}
          </Button>
        </div>
      </div>

      {/* 三栏 */}
      <div data-lenis-prevent className="flex min-h-0 flex-1">
        {/* 左栏：会话列表 */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
          className="flex min-h-0 shrink-0"
        >
          <ConversationList
            ref={searchRef}
            conversations={filtered}
            selectedId={selectedId}
            onSelect={selectConversation}
            search={search}
            onSearchChange={setSearch}
            intent={intent}
            onIntentChange={setIntent}
            readIds={readIds}
            totalUnreadCount={conversationCountsError || !conversationCounts ? null : conversationCounts.unreadCount}
          />
        </motion.div>

        {/* 中栏：会话流 */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1, ease: EASE }}
          className="flex min-w-0 flex-1"
        >
          {selectedConv ? (
            <MessageThread
              conv={selectedConv}
              messages={threads[selectedConv.conversationId] ?? []}
              autonomousReplyRuns={autonomousReplyRunsState.conversationId === selectedConv.conversationId
                ? autonomousReplyRunsState.runs
                : []}
              autonomousReplyRunsStatus={autonomousReplyRunsState.conversationId === selectedConv.conversationId
                ? autonomousReplyRunsState.status === 'idle' ? 'loading' : autonomousReplyRunsState.status
                : 'loading'}
              autonomousReplyRunsError={autonomousReplyRunsState.conversationId === selectedConv.conversationId
                ? localErrorMessage(autonomousReplyRunsState.error, t)
                : undefined}
              showTranslated={translationState === 'translated'}
              translationStatus={translationState === 'loading' ? 'loading' : translationState === 'error' ? 'error' : 'idle'}
              onToggleTranslate={() => void toggleTranslation()}
              starred={Boolean(selectedConv.starred)}
              onToggleStar={() => void persistConversationState(selectedConv.conversationId, {
                starred: !selectedConv.starred,
              })}
              onAssign={leaveCrmMutationUnwired}
              onMarkUnread={() => {
                void persistConversationState(selectedConv.conversationId, { read: false }).then((saved) => {
                  if (saved) toast.info(tRef.current('inbox.markedUnread'))
                })
              }}
              onArchive={() => {
                const conversationId = selectedConv.conversationId
                void persistConversationState(conversationId, { archived: true }).then((saved) => {
                  if (!saved) return
                  setSelectedId(null)
                  setPendingAttachments([])
                  toast.success(tRef.current('inbox.conversationArchived'), {
                    action: {
                      label: tRef.current('inbox.undo'),
                      onClick: () => void persistConversationState(conversationId, { archived: false }),
                    },
                  })
                })
              }}
              onView360={() => selectedConv.leadId && navigate(`/leads?leadId=${encodeURIComponent(selectedConv.leadId)}`)}
              suggestionVisible={sugState === 'visible' && selectedConv.draft.paragraphs.length > 0}
              suggestionExpanded={suggestionExpanded}
              onToggleSuggestionExpanded={() => setSuggestionExpandedByConversation((states) => ({
                ...states,
                [selectedConv.conversationId]: !suggestionExpanded,
              }))}
              tone={tone}
              onToneChange={(t) => setTones((prev) => ({ ...prev, [selectedConv.conversationId]: t }))}
              nonce={nonce}
              regenerating={regenerating}
              onRegenerate={() => void generateSuggestion(true)}
              onAdopt={(text) => requestSend(text)}
              onEditDraft={(text) => {
                setInput(text)
                setSugStates((s) => ({ ...s, [selectedConv.conversationId]: 'collapsed' }))
                setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.conversationId]: false }))
                toast.info(t('inbox.draftLoaded'), { description: t('inbox.editThenSendShortcut') })
              }}
              onDismissSuggestion={() => {
                setSugStates((s) => ({ ...s, [selectedConv.conversationId]: 'collapsed' }))
                setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.conversationId]: false }))
              }}
              onGenerateSuggestion={() => {
                void generateSuggestion(false)
              }}
              input={input}
              onInputChange={setInput}
              attachments={pendingAttachments}
              onAddAttachments={addAttachments}
              onRemoveAttachment={(index) => setPendingAttachments((files) => files.filter((_, itemIndex) => itemIndex !== index))}
              onSend={() => requestSend(input)}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center bg-sand-50">
              <EmptyState
                icon={InboxIcon}
                title={t('inbox.selectConversationToStart')}
                description={t('inbox.aiPreparedSuggestions', { count: 6 })}
              />
            </div>
          )}
        </motion.div>

        {/* 右栏：客户画像 */}
        {selectedConv && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.2, ease: EASE }}
            className="flex min-h-0 shrink-0"
          >
            <CustomerPanel
              conv={selectedConv}
              onView360={() => selectedConv.leadId && navigate(`/leads?leadId=${encodeURIComponent(selectedConv.leadId)}`)}
              onCreateQuote={leaveCrmMutationUnwired}
              onTransfer={leaveCrmMutationUnwired}
            />
          </motion.div>
        )}
      </div>

      {/* 发送确认（人工授权） */}
      <SendConfirmDialog
        conv={selectedConv}
        text={confirmText ?? ''}
        attachments={pendingAttachments}
        open={confirmText !== null}
        onOpenChange={(open) => !open && setConfirmText(null)}
        onConfirm={() => confirmText !== null && void doSend(confirmText, pendingAttachments)}
      />
    </motion.div>
  )
}

function attachmentErrorText(
  error: AttachmentValidationError,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  switch (error.code) {
    case 'too-many': return t('inbox.attachmentTooMany')
    case 'total-too-large': return t('inbox.attachmentTotalTooLarge')
    case 'empty': return error.fileName
      ? t('inbox.attachmentEmptyFile', { file: error.fileName })
      : t('inbox.attachmentEmpty')
    case 'file-too-large': return error.fileName
      ? t('inbox.attachmentFileTooLargeNamed', { file: error.fileName })
      : t('inbox.attachmentFileTooLarge')
    case 'unsupported-type': return error.fileName
      ? t('inbox.attachmentUnsupportedTypeNamed', { file: error.fileName })
      : t('inbox.attachmentUnsupportedType')
    case 'mime-mismatch': return error.fileName
      ? t('inbox.attachmentMimeMismatchNamed', { file: error.fileName })
      : t('inbox.attachmentMimeMismatch')
  }
}
