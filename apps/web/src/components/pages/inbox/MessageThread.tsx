import { useEffect, useRef, useState } from 'react'
import {
  FileText, Image, Languages, MoreHorizontal, Paperclip, SendHorizontal, Star, UserPlus,
} from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { CHANNEL_MAP } from '@/data/mock'
import { ChannelIcon } from '@/components/shared'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { customerOf, type ChatMessage, type Conversation } from './inbox-data'
import { AiSuggestionCard, SuggestionCollapsed, type Tone } from './AiSuggestionCard'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/* ---------------- 消息气泡 ---------------- */

function TimeDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <span className="h-px flex-1 bg-sand-200" />
      <span className="text-caption text-sand-400">{label}</span>
      <span className="h-px flex-1 bg-sand-200" />
    </div>
  )
}

function SystemEvent({ text, index }: { text: string; index: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: index * 0.06, ease: EASE }}
      className="flex items-center gap-3"
    >
      <span className="h-px flex-1 bg-sand-200" />
      <span className="text-caption text-sand-500">{text}</span>
      <span className="h-px flex-1 bg-sand-200" />
    </motion.div>
  )
}

function CustomerBubble({
  msg, index, showTranslated, language,
}: { msg: ChatMessage; index: number; showTranslated: boolean; language: string }) {
  const [expandTr, setExpandTr] = useState(false)
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: index * 0.06, ease: EASE }}
      className="flex justify-start"
    >
      <div className="max-w-[75%] rounded-lg rounded-tl-sm border border-sand-200 bg-white px-3.5 py-2.5">
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={showTranslated ? 'zh' : 'orig'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="text-body-sm leading-6 text-sand-800"
          >
            {showTranslated ? (msg.translated ?? msg.original) : msg.original}
          </motion.p>
        </AnimatePresence>
        {showTranslated && (
          <p className="mt-1 flex items-center gap-1 text-caption text-sand-400">
            <Languages size={11} />
            原文：{language} · 已翻译为中文
          </p>
        )}
        {!showTranslated && msg.translated && (
          <div className="mt-1">
            <button
              type="button"
              onClick={() => setExpandTr((v) => !v)}
              className="flex cursor-pointer items-center gap-1 text-caption text-pine-600 hover:text-pine-700"
            >
              <Languages size={11} />
              {expandTr ? '收起翻译' : '显示翻译'}
            </button>
            <AnimatePresence initial={false}>
              {expandTr && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <p className="pt-1 text-caption leading-5 text-sand-600">{msg.translated}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
        {msg.attachment && (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-sand-200 bg-sand-50 px-2 py-1 text-caption text-sand-700">
            <FileText size={12} className="text-danger" />
            {msg.attachment.name}
            <span className="font-mono text-[10px] text-sand-400">{msg.attachment.size}</span>
          </div>
        )}
        <p className="mt-1 font-mono text-[10px] text-sand-400">{msg.time}</p>
      </div>
    </motion.div>
  )
}

function MeBubble({ msg, index }: { msg: ChatMessage; index: number }) {
  const isNew = msg.id.startsWith('local-')
  return (
    <motion.div
      initial={isNew ? { opacity: 0, scale: 0.96 } : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={
        isNew
          ? { type: 'spring', stiffness: 380, damping: 22 }
          : { duration: 0.3, delay: index * 0.06, ease: EASE }
      }
      className="flex justify-end"
    >
      <div className="max-w-[75%]">
        <div className="rounded-lg rounded-tr-sm bg-pine-800 px-3.5 py-2.5">
          <p className="whitespace-pre-wrap text-body-sm leading-6 text-[#F2F7F4]">{msg.text}</p>
        </div>
        <p className="mt-1 text-right font-mono text-[10px] text-sand-400">
          {msg.readAt ? `已读 ${msg.readAt}` : msg.time}
        </p>
      </div>
    </motion.div>
  )
}

/* ---------------- 会话流（中栏） ---------------- */

interface MessageThreadProps {
  conv: Conversation
  messages: readonly ChatMessage[]
  showTranslated: boolean
  onToggleTranslate: () => void
  starred: boolean
  onToggleStar: () => void
  onAssign: (member: string) => void
  onMarkUnread: () => void
  onArchive: () => void
  onView360: () => void
  suggestionVisible: boolean
  tone: Tone
  onToneChange: (t: Tone) => void
  nonce: number
  regenerating: boolean
  onRegenerate: () => void
  onAdopt: (text: string) => void
  onEditDraft: (text: string) => void
  onDismissSuggestion: () => void
  onGenerateSuggestion: () => void
  input: string
  onInputChange: (v: string) => void
  onSend: () => void
}

export function MessageThread(props: MessageThreadProps) {
  const {
    conv, messages, showTranslated, onToggleTranslate,
    starred, onToggleStar, onAssign, onMarkUnread, onArchive, onView360,
    suggestionVisible, tone, onToneChange, nonce, regenerating,
    onRegenerate, onAdopt, onEditDraft, onDismissSuggestion, onGenerateSuggestion,
    input, onInputChange, onSend,
  } = props
  const customer = customerOf(conv)
  const channel = CHANNEL_MAP[conv.channel]
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, conv.customerId])

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-sand-50">
      {/* 会话头 */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-sand-200 bg-white px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-h3 text-sand-900">{customer.contact.name}</h3>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">
                <ChannelIcon channel={conv.channel} size={11} />
                来自 {channel.label} · {conv.language}
              </span>
            </div>
            <p className="truncate text-caption text-sand-500">
              {customer.company} · {customer.contact.title}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleTranslate}
            aria-pressed={showTranslated}
            title={showTranslated ? '切换为原文' : '切换为中文翻译'}
            className={cn(
              'flex h-8 cursor-pointer items-center gap-1 rounded-md px-2 text-caption transition-colors duration-fast',
              showTranslated ? 'bg-pine-100 font-medium text-pine-700' : 'text-sand-500 hover:bg-sand-100',
            )}
          >
            <Languages size={14} />
            {showTranslated ? '中文' : '原文'}
          </button>
          <button
            type="button"
            onClick={onToggleStar}
            aria-label="星标会话"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-sand-100"
          >
            <Star size={15} className={cn(starred && 'fill-amber-500 text-amber-500')} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="分配会话"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-sand-100"
              >
                <UserPlus size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44 rounded-lg">
              {['李婷 · 欧洲区', '王磊 · 美洲区', '陈曦 · 亚太区'].map((m) => (
                <DropdownMenuItem key={m} className="cursor-pointer" onSelect={() => onAssign(m)}>
                  分配给 {m}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="更多操作"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-sand-100"
              >
                <MoreHorizontal size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44 rounded-lg">
              <DropdownMenuItem className="cursor-pointer" onSelect={onView360}>查看客户 360</DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer" onSelect={onMarkUnread}>标为未读</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer" onSelect={onArchive}>归档会话</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* 消息流 */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[720px] flex-col gap-3.5">
          <TimeDivider label="今天 10:24" />
          {messages.map((m, i) => {
            if (m.from === 'system') return <SystemEvent key={m.id} text={m.text ?? ''} index={i} />
            if (m.from === 'me') return <MeBubble key={m.id} msg={m} index={i} />
            return (
              <CustomerBubble key={m.id} msg={m} index={i} showTranslated={showTranslated} language={conv.language} />
            )
          })}
        </div>
      </div>

      {/* 输入区 */}
      <div className="shrink-0 border-t border-sand-200 bg-white px-6 py-3">
        <div className="mx-auto flex max-w-[720px] flex-col gap-2.5">
          <AnimatePresence initial={false}>
            {suggestionVisible ? (
              <AiSuggestionCard
                key="suggestion"
                conv={conv}
                tone={tone}
                onToneChange={onToneChange}
                nonce={nonce}
                regenerating={regenerating}
                onRegenerate={onRegenerate}
                onAdopt={onAdopt}
                onEdit={onEditDraft}
                onDismiss={onDismissSuggestion}
              />
            ) : (
              <SuggestionCollapsed key="collapsed" onGenerate={onGenerateSuggestion} />
            )}
          </AnimatePresence>
          <div className="flex items-end gap-2">
            <div className="flex gap-0.5 pb-1">
              <button
                type="button"
                aria-label="添加附件"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-100"
              >
                <Paperclip size={15} />
              </button>
              <button
                type="button"
                aria-label="添加图片"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-100"
              >
                <Image size={15} />
              </button>
            </div>
            <textarea
              value={input}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  onSend()
                }
              }}
              rows={2}
              placeholder="输入回复，或采用上方 AI 建议…（Ctrl+Enter 发送）"
              className="max-h-32 flex-1 resize-none rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-800 placeholder:text-sand-400 focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
            />
            <button
              type="button"
              onClick={onSend}
              disabled={!input.trim()}
              aria-label="发送"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md bg-pine-800 text-white transition-colors duration-fast hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SendHorizontal size={15} />
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
