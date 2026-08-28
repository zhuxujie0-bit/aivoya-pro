import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  customerOf, TODAY_PENDING,
  type ChatMessage, type Conversation, type Intent,
} from '@/components/pages/inbox/inbox-data'
import { ConversationList } from '@/components/pages/inbox/ConversationList'
import { MessageThread } from '@/components/pages/inbox/MessageThread'
import { CustomerPanel } from '@/components/pages/inbox/CustomerPanel'
import { SendConfirmDialog } from '@/components/pages/inbox/SendConfirmDialog'
import { sendConversationReply } from '@/lib/email/client'
import { generateConversationDraft, listLiveConversations } from '@/lib/email/inbox-client'
import { mapLiveConversation, preserveSelectedConversation } from '@/components/pages/inbox/live-data'
import { formatAttachmentSize, selectComposerAttachments } from '@/components/pages/inbox/attachment-selection'
import type { Tone } from '@/components/pages/inbox/AiSuggestionCard'
import type { AttachmentKind } from '@/lib/email/attachment-rules'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]
const leaveCrmMutationUnwired = () => undefined

type SugState = 'visible' | 'collapsed' | 'sent'

function nowTime(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function replySubject(subject: string): string {
  return /^\s*re\s*:/i.test(subject) ? subject : `Re: ${subject}`
}

export default function Inbox() {
  const navigate = useNavigate()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [intent, setIntent] = useState<Intent | 'all'>('all')
  const [channelFilter, setChannelFilter] = useState<'all' | ChannelKey>('all')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(new Set())
  const [starred, setStarred] = useState<ReadonlySet<string>>(new Set(['bayern']))
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const [showTranslated, setShowTranslated] = useState(false)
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
  const searchRef = useRef<HTMLInputElement>(null)

  const refreshConversations = useCallback(async () => {
    const result = await listLiveConversations()
    if (!result.ok || !result.conversations) return
    const live = result.conversations.map(mapLiveConversation)
    setConversations(live)
    setThreads(Object.fromEntries(live.map((conversation) => [conversation.customerId, [...conversation.messages]])))
    setSelectedId((current) => preserveSelectedConversation(current, live))
  }, [])

  useEffect(() => {
    void Promise.resolve().then(refreshConversations)
    const interval = window.setInterval(() => void refreshConversations(), 15_000)
    return () => {
      window.clearInterval(interval)
    }
  }, [refreshConversations])

  const selectedConv = useMemo(
    () => conversations.find((c) => c.customerId === selectedId && !hiddenIds.has(c.customerId)) ?? null,
    [conversations, selectedId, hiddenIds],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return conversations.filter((c) => {
      if (hiddenIds.has(c.customerId)) return false
      const customer = customerOf(c)
      if (q && !`${customer.contact.name} ${customer.company} ${c.preview}`.toLowerCase().includes(q)) return false
      if (intent !== 'all' && c.intent !== intent) return false
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false
      if (unreadOnly && (c.unread === 0 || readIds.has(c.customerId))) return false
      return true
    })
  }, [conversations, search, intent, channelFilter, unreadOnly, readIds, hiddenIds])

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
    if (conv.customerId !== selectedId) setPendingAttachments([])
    setSelectedId(conv.customerId)
    setReadIds((prev) => new Set(prev).add(conv.customerId))
  }

  /* ---------------- 发送流（AI 辅助开启 → 先人工授权） ---------------- */
  const doSend = async (text: string, attachments: File[] = pendingAttachments) => {
    if (!selectedConv) return
    if (sendingReply || selectedConv.canReply === false) return

    const customer = customerOf(selectedConv)
    const recipientEmail = selectedConv.customerHandle
    if (selectedConv.channel === 'email' && !recipientEmail?.includes('@')) {
      toast.error('无法发送真实邮件', { description: '该会话缺少可发送邮箱，请先在线索池补全邮箱。' })
      return
    }

    setSendingReply(true)
    const result = await sendConversationReply({
      conversationId: selectedConv.customerId,
      subject: selectedConv.channel === 'email' ? replySubject(selectedConv.subject || customer.company) : selectedConv.subject ?? '',
      body: text,
      recipients: selectedConv.channel === 'email' ? [{
        leadId: selectedConv.customerId,
        email: recipientEmail!,
        fullName: customer.contact.name,
        company: customer.company,
      }] : [],
      ...(attachments.length ? { attachments } : {}),
    }, {
      idempotencyKey: `reply-${selectedConv.customerId}-${Date.now()}`,
    })
    const directSendFailed = (selectedConv.channel === 'email' || selectedConv.channel === 'linkedin')
      && (!result.summary || result.summary.sent <= 0)
    if (!result.ok || directSendFailed) {
      setSendingReply(false)
      const failureTitle = selectedConv.channel === 'email'
        ? '真实邮件未发送'
        : selectedConv.channel === 'linkedin'
          ? 'LinkedIn 消息未发送'
          : 'WhatsApp 回复未提交'
      const fallbackMessage = selectedConv.channel === 'email'
        ? '请先在系统设置中连接可用的企业邮箱。'
        : selectedConv.channel === 'linkedin'
          ? '请先在系统设置中连接 LinkedIn 账号。'
          : '请检查 WhatsApp 商务账号连接状态。'
      toast.error(failureTitle, {
        description: result.error?.message ?? fallbackMessage,
      })
      return
    }

    setInput('')
    setPendingAttachments([])
    setSugStates((s) => ({ ...s, [selectedConv.customerId]: 'sent' }))
    setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.customerId]: false }))
    setReadIds((prev) => new Set(prev).add(selectedConv.customerId))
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
      setThreads((t) => ({ ...t, [selectedConv.customerId]: [...(t[selectedConv.customerId] ?? []), msg] }))
    } else {
      await refreshConversations()
    }
    setSendingReply(false)
    toast.success(selectedConv.channel === 'whatsapp' ? 'WhatsApp 回复已提交' : '已发送', {
      description: `已通过 ${CHANNEL_MAP[selectedConv.channel].label} 发送至 ${customerOf(selectedConv).contact.name}`,
    })
  }

  const requestSend = (text: string) => {
    if (selectedConv?.canReply === false) {
      toast.info('此会话当前不可回复')
      return
    }
    if (!text.trim() && pendingAttachments.length === 0) {
      toast.info('请输入回复内容或添加附件')
      return
    }
    if (aiMode) setConfirmText(text)
    else void doSend(text)
  }

  const addAttachments = (files: File[], kind: AttachmentKind) => {
    const result = selectComposerAttachments(pendingAttachments, files, kind)
    if (result.errorMessage) {
      toast.error('无法添加附件', { description: result.errorMessage })
      return
    }
    setPendingAttachments(result.files)
  }

  const sugState: SugState = selectedConv ? (sugStates[selectedConv.customerId] ?? 'visible') : 'collapsed'
  const suggestionExpanded = selectedConv ? (suggestionExpandedByConversation[selectedConv.customerId] ?? false) : false
  const tone: Tone = selectedConv ? (tones[selectedConv.customerId] ?? '正式') : '正式'
  const nonce = selectedConv ? (nonces[selectedConv.customerId] ?? 0) : 0

  const generateSuggestion = async (force: boolean) => {
    if (!selectedConv || regenerating) return
    if (!force && selectedConv.draft.paragraphs.length > 0) {
      setSugStates((states) => ({ ...states, [selectedConv.customerId]: 'visible' }))
      setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.customerId]: false }))
      setNonces((values) => ({ ...values, [selectedConv.customerId]: (values[selectedConv.customerId] ?? 0) + 1 }))
      return
    }

    setRegenerating(true)
    const result = await generateConversationDraft(selectedConv.customerId)
    setRegenerating(false)
    if (!result.ok || !result.draft) {
      toast.info('暂时无法生成建议回复', {
        description: result.error?.message ?? '请稍后重试。',
      })
      return
    }

    const generated = result.draft
    setConversations((items) => items.map((item) => item.customerId === selectedConv.customerId
      ? {
          ...item,
          intent: generated.intent,
          language: generated.language,
          aiNote: generated.aiNote,
          draft: {
            basedOn: generated.evidence.length ? '已验证客户与产品证据' : '邮件上下文',
            paragraphs: generated.paragraphs,
            evidence: generated.evidence.map((evidence) => ({
              file: evidence.providerId,
              type: 'record' as const,
              summary: evidence.claim,
              confidence: Math.round(evidence.confidence * 100),
              time: '刚刚',
            })),
          },
        }
      : item))
    setSugStates((states) => ({ ...states, [selectedConv.customerId]: 'visible' }))
    setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.customerId]: false }))
    setNonces((values) => ({ ...values, [selectedConv.customerId]: (values[selectedConv.customerId] ?? 0) + 1 }))
    toast.success(force ? '已重新生成建议回复' : '已生成建议回复')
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
        <h3 className="shrink-0 text-h3 text-sand-900">统一回复</h3>
        <p className="hidden truncate text-caption text-sand-500 lg:block">
          今日待回 <span className="font-mono font-semibold text-amber-600">{TODAY_PENDING}</span>
          {' '}· 平均首响 <span className="font-mono font-semibold text-sand-800">12</span> 分钟
          <span className="text-sand-400">（行业平均 4 小时+）</span>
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
              全部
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
            <Switch checked={unreadOnly} onCheckedChange={setUnreadOnly} aria-label="仅未读" />
            仅未读
          </label>
          {/* 批量分配 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <UserPlus size={14} />
                批量分配
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 rounded-lg">
              {['李婷 · 欧洲区', '王磊 · 美洲区', '陈曦 · 亚太区'].map((m) => (
                <DropdownMenuItem
                  key={m}
                  className="cursor-pointer"
                  onSelect={leaveCrmMutationUnwired}
                >
                  分配给 {m}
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
                setSugStates((s) => ({ ...s, [selectedConv.customerId]: next ? 'visible' : 'collapsed' }))
                setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.customerId]: false }))
              }
              toast.info(next ? 'AI 辅助模式已开启' : 'AI 辅助模式已关闭', {
                description: next ? 'AI 建议回复将自动显示（默认折叠）' : '发送前不再弹出人工授权确认',
              })
            }}
          >
            <Sparkles size={14} />
            AI 辅助模式{aiMode ? ' · 开' : ' · 关'}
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
              messages={threads[selectedConv.customerId] ?? []}
              showTranslated={showTranslated}
              onToggleTranslate={() => setShowTranslated((v) => !v)}
              starred={starred.has(selectedConv.customerId)}
              onToggleStar={() =>
                setStarred((prev) => {
                  const next = new Set(prev)
                  if (next.has(selectedConv.customerId)) next.delete(selectedConv.customerId)
                  else next.add(selectedConv.customerId)
                  return next
                })
              }
              onAssign={leaveCrmMutationUnwired}
              onMarkUnread={() => {
                setReadIds((prev) => {
                  const next = new Set(prev)
                  next.delete(selectedConv.customerId)
                  return next
                })
                toast.info('已标为未读')
              }}
              onArchive={() => {
                setHiddenIds((prev) => new Set(prev).add(selectedConv.customerId))
                setSelectedId(null)
                setPendingAttachments([])
                toast.success('会话已归档', {
                  action: {
                    label: '撤销',
                    onClick: () =>
                      setHiddenIds((prev) => {
                        const next = new Set(prev)
                        next.delete(selectedConv.customerId)
                        return next
                      }),
                  },
                })
              }}
              onView360={() => navigate('/leads')}
              suggestionVisible={sugState === 'visible' && selectedConv.draft.paragraphs.length > 0}
              suggestionExpanded={suggestionExpanded}
              onToggleSuggestionExpanded={() => setSuggestionExpandedByConversation((states) => ({
                ...states,
                [selectedConv.customerId]: !suggestionExpanded,
              }))}
              tone={tone}
              onToneChange={(t) => setTones((prev) => ({ ...prev, [selectedConv.customerId]: t }))}
              nonce={nonce}
              regenerating={regenerating}
              onRegenerate={() => void generateSuggestion(true)}
              onAdopt={(text) => requestSend(text)}
              onEditDraft={(text) => {
                setInput(text)
                setSugStates((s) => ({ ...s, [selectedConv.customerId]: 'collapsed' }))
                setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.customerId]: false }))
                toast.info('草稿已载入输入框', { description: '可编辑后发送（Ctrl+Enter）' })
              }}
              onDismissSuggestion={() => {
                setSugStates((s) => ({ ...s, [selectedConv.customerId]: 'collapsed' }))
                setSuggestionExpandedByConversation((states) => ({ ...states, [selectedConv.customerId]: false }))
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
                title="选择左侧会话开始处理"
                description="AI 已为 6 条会话准备好建议回复"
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
              onView360={() => navigate('/leads')}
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
