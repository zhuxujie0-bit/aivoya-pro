import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  FileText, Image, Languages, Loader2, MoreHorizontal, Paperclip, SendHorizontal, Star, UserPlus, X,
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
import { ComposerAssetPicker } from './ComposerAssetPicker'
import { formatAttachmentSize } from './attachment-selection'
import { bindConversationAssetWorkflow } from '@/lib/email/composer-assets-client'
import type { AttachmentKind } from '@/lib/email/attachment-rules'
import type { AutonomousReplyRunDto } from '@/lib/email/inbox-client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'
import { getInboxPresentation, type LocalizedInboxText } from './inbox-data'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]
const DOCUMENT_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.txt,.rtf,.csv,.dwg,.dxf,.step,.stp,.iges,.igs,.stl,.obj,.3mf,.zip'
const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.tif,.tiff,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,image/tiff'
const ASSIGNEES = [
  originalText('李婷 · 欧洲区'),
  originalText('王磊 · 美洲区'),
  originalText('陈曦 · 亚太区'),
] as const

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
  const { t } = useLanguage()
  const [expandTr, setExpandTr] = useState(false)
  const messageAttachments = msg.attachments ?? (msg.attachment ? [msg.attachment] : [])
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
        {showTranslated && msg.translated && (
          <p className="mt-1 flex items-center gap-1 text-caption text-sand-400">
            <Languages size={11} />
            {t('inbox.originalTranslatedToChinese', { language })}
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
              {t(expandTr ? 'inbox.collapseTranslation' : 'inbox.showTranslation')}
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
        {messageAttachments.map((attachment) => (
          <a key={`${attachment.name}-${attachment.size}`} href={attachment.url} target={attachment.url ? '_blank' : undefined} rel="noreferrer" className="mr-1 mt-2 inline-flex items-center gap-1.5 rounded-md border border-sand-200 bg-sand-50 px-2 py-1 text-caption text-sand-700">
            <FileText size={12} className="text-danger" />
            {attachment.name}
            <span className="font-mono text-[10px] text-sand-400">{attachment.size}</span>
          </a>
        ))}
        <p className="mt-1 font-mono text-[10px] text-sand-400">{msg.time}</p>
      </div>
    </motion.div>
  )
}

function MeBubble({ msg, index }: { msg: ChatMessage; index: number }) {
  const { t } = useLanguage()
  const isNew = msg.id.startsWith('local-')
  const messageAttachments = msg.attachments ?? (msg.attachment ? [msg.attachment] : [])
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
          {msg.text && <p className="whitespace-pre-wrap text-body-sm leading-6 text-[#F2F7F4]">{msg.text}</p>}
          {messageAttachments.map((attachment) => (
            <a key={`${attachment.name}-${attachment.size}`} href={attachment.url} target={attachment.url ? '_blank' : undefined} rel="noreferrer" className="mr-1 mt-2 inline-flex items-center gap-1.5 rounded-md border border-white/20 bg-white/10 px-2 py-1 text-caption text-white">
              <FileText size={12} />
              {attachment.name}
              <span className="font-mono text-[10px] text-white/60">{attachment.size}</span>
            </a>
          ))}
        </div>
        <p className="mt-1 text-right font-mono text-[10px] text-sand-400">
          {msg.readAt ? t('inbox.readAt', { time: msg.readAt }) : msg.time}
        </p>
      </div>
    </motion.div>
  )
}

const AUTONOMOUS_REPLY_STATUS_LABELS: Record<AutonomousReplyRunDto['status'], TranslationKey> = {
  sent: 'inbox.statusSent',
  held: 'inbox.statusHeld',
  skipped: 'inbox.statusSkipped',
  error: 'inbox.statusError',
}

function formatAutonomousReplyRunTime(value: string, locale: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'medium' })
}

function RunField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,170px)_minmax(0,1fr)] gap-3">
      <dt className="text-sand-500">{label}</dt>
      <dd className="min-w-0 break-words text-sand-800">{value}</dd>
    </div>
  )
}

function AutonomousReplyRunCard({ run }: { run: AutonomousReplyRunDto }) {
  const { locale, t } = useLanguage()
  const statusKey = Object.hasOwn(AUTONOMOUS_REPLY_STATUS_LABELS, run.status)
    ? AUTONOMOUS_REPLY_STATUS_LABELS[run.status]
    : null
  return (
    <article className="rounded-lg border border-sand-200 bg-white p-3.5 shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <time className="font-mono text-caption text-sand-500" dateTime={run.createdAt}>
          {formatAutonomousReplyRunTime(run.createdAt, locale)}
        </time>
        <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-700">
          {t('inbox.resultPrefix')}{statusKey ? t(statusKey) : run.status}
        </span>
      </div>

      <dl className="mt-3 space-y-1.5 text-caption">
        {run.reason !== null && <RunField label={t('inbox.reason')} value={run.reason} />}
        {run.inboundVerdict !== null && <RunField label={t('inbox.shouhengPrecheckVerdict')} value={run.inboundVerdict} />}
        {run.inboundReason !== null && <RunField label={t('inbox.shouhengPrecheckReason')} value={run.inboundReason} />}
        {run.sendPreflightOk !== null && <RunField label={t('inbox.sendPreflightCheck')} value={t(run.sendPreflightOk ? 'inbox.passed' : 'inbox.failed')} />}
        {run.sendPreflightReason !== null && <RunField label={t('inbox.sendPreflightReason')} value={run.sendPreflightReason} />}
        {run.draftVerdict !== null && <RunField label={t('inbox.shouhengDraftVerdict')} value={run.draftVerdict} />}
        {run.draftReason !== null && <RunField label={t('inbox.shouhengDraftReason')} value={run.draftReason} />}
        {run.attachmentDecision !== null && <RunField label={t('inbox.attachmentDecision')} value={run.attachmentDecision} />}
        {run.attachmentReasons !== null && (
          <RunField label={t('inbox.attachmentDecisionReason')} value={run.attachmentReasons.join(t('inbox.listSeparator'))} />
        )}
        {run.draftLanguage !== null && <RunField label={t('inbox.draftLanguage')} value={run.draftLanguage} />}
        {run.draftChars !== null && <RunField label={t('inbox.draftCharacterCount')} value={t(run.draftChars === 1 ? 'inbox.oneCharacter' : 'inbox.characterCount', { count: run.draftChars })} />}
        {run.draftMs !== null && <RunField label={t('inbox.draftingDuration')} value={t(run.draftMs === 1 ? 'inbox.oneMillisecond' : 'inbox.millisecondCount', { count: run.draftMs })} />}
        {run.totalMs !== null && <RunField label={t('inbox.totalDuration')} value={t(run.totalMs === 1 ? 'inbox.oneMillisecond' : 'inbox.millisecondCount', { count: run.totalMs })} />}
      </dl>

      {run.draftBody !== null && (
        <details className="mt-3 rounded-md border border-sand-200 bg-sand-50 px-3 py-2">
          <summary className="cursor-pointer text-caption font-medium text-pine-700">{t('inbox.draftBody')}</summary>
          <p className="mt-2 whitespace-pre-wrap break-words border-t border-sand-200 pt-2 text-body-sm leading-6 text-sand-800">
            {run.draftBody}
          </p>
        </details>
      )}
    </article>
  )
}

function AutonomousReplyRunsPanel({
  runs,
  status,
  errorMessage,
}: {
  runs: readonly AutonomousReplyRunDto[]
  status: 'loading' | 'success' | 'error'
  errorMessage?: string
}) {
  const { t } = useLanguage()
  const orderedRuns = [...runs].sort((left, right) => (
    new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
  ))

  return (
    <section aria-label={t('inbox.autonomousReplyHistory')} className="mt-6 border-t border-sand-200 pt-5">
      <div>
        <h4 className="text-body-sm font-semibold text-sand-900">{t('inbox.autonomousReplyHistory')}</h4>
      </div>

      {status === 'loading' && (
        <p role="status" className="mt-3 text-caption text-sand-500">{t('inbox.loadingAutonomousReplyHistory')}</p>
      )}
      {status === 'error' && (
        <p role="alert" className="mt-3 text-caption text-danger">
          {t('inbox.autonomousReplyHistoryLoadFailed')}{errorMessage ? t('inbox.errorDetail', { message: errorMessage }) : ''}
        </p>
      )}
      {status === 'success' && orderedRuns.length === 0 && (
        <p className="mt-3 text-caption text-sand-500">{t('inbox.noAutonomousReplyHistory')}</p>
      )}
      {status === 'success' && orderedRuns.length > 0 && (
        <div className="mt-3 space-y-3">
          {orderedRuns.map((run) => <AutonomousReplyRunCard key={run.id} run={run} />)}
        </div>
      )}
    </section>
  )
}

/* ---------------- 会话流（中栏） ---------------- */

interface MessageThreadProps {
  conv: Conversation
  messages: readonly ChatMessage[]
  autonomousReplyRuns: readonly AutonomousReplyRunDto[]
  autonomousReplyRunsStatus: 'loading' | 'success' | 'error'
  autonomousReplyRunsError?: string
  showTranslated: boolean
  translationStatus: 'idle' | 'loading' | 'error'
  onToggleTranslate: () => void
  starred: boolean
  onToggleStar: () => void
  onAssign: (member: string) => void
  onMarkUnread: () => void
  onArchive: () => void
  onView360: () => void
  suggestionVisible: boolean
  suggestionExpanded: boolean
  onToggleSuggestionExpanded: () => void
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
  attachments: readonly File[]
  onAddAttachments: (files: File[], kind: AttachmentKind) => void
  onRemoveAttachment: (index: number) => void
  onSend: () => void
  sending: boolean
}

export function MessageThread(props: MessageThreadProps) {
  const { t } = useLanguage()
  const {
    conv, messages, autonomousReplyRuns, autonomousReplyRunsStatus, autonomousReplyRunsError,
    showTranslated, translationStatus, onToggleTranslate,
    starred, onToggleStar, onAssign, onMarkUnread, onArchive, onView360,
    suggestionVisible, suggestionExpanded, onToggleSuggestionExpanded, tone, onToneChange, nonce, regenerating,
    onRegenerate, onAdopt, onEditDraft, onDismissSuggestion, onGenerateSuggestion,
    input, onInputChange, attachments, onAddAttachments, onRemoveAttachment, onSend, sending,
  } = props
  const customer = customerOf(conv)
  const presentation = getInboxPresentation(conv)
  const channel = CHANNEL_MAP[conv.channel]
  const canReply = conv.canReply !== false
  const canAttach = canReply && conv.channel !== 'linkedin'
  const scrollRef = useRef<HTMLDivElement>(null)
  const documentInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [assetPickerKind, setAssetPickerKind] = useState<'IMAGE' | 'DOCUMENT' | 'VIDEO' | undefined>()
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, conv.conversationId])

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-sand-50">
      {/* 会话头 */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-sand-200 bg-white px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-h3 text-sand-900">{displayText(conv.displayName, presentation?.displayName, t)}</h3>
              <span className="inline-flex min-w-0 max-w-[360px] items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">
                <ChannelIcon channel={conv.channel} size={11} />
                <span className="truncate">{t('inbox.fromChannel', { channel: channel.label, handle: conv.customerHandle })}</span>
              </span>
              <span className="shrink-0 text-caption text-sand-400">{displayText(conv.language, presentation?.language, t)}</span>
            </div>
            <p className="truncate text-caption text-sand-500">
              {displayText(customer.company, presentation?.customerCompany, t)} · {displayText(customer.contact.title, presentation?.customerTitle, t)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleTranslate}
            disabled={translationStatus === 'loading'}
            aria-pressed={showTranslated}
            aria-label={t(translationStatus === 'error' ? 'inbox.retryTranslation' : showTranslated ? 'inbox.switchToOriginal' : 'inbox.switchToChineseTranslation')}
            title={t(translationStatus === 'error' ? 'inbox.translationFailedRetry' : showTranslated ? 'inbox.switchToOriginal' : 'inbox.switchToChineseTranslation')}
            className={cn(
              'flex h-8 cursor-pointer items-center gap-1 rounded-md px-2 text-caption transition-colors duration-fast',
              showTranslated ? 'bg-pine-100 font-medium text-pine-700' : 'text-sand-500 hover:bg-sand-100',
              translationStatus === 'error' && 'bg-danger-bg text-danger',
            )}
          >
            <Languages size={14} />
            {t(translationStatus === 'loading' ? 'inbox.translating' : translationStatus === 'error' ? 'inbox.retryTranslation' : showTranslated ? 'inbox.chinese' : 'inbox.original')}
          </button>
          <button
            type="button"
            onClick={onToggleStar}
            aria-label={t(starred ? 'inbox.unstarConversation' : 'inbox.starConversation')}
            aria-pressed={starred}
            className={cn(
              'flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-sand-100',
              starred && 'bg-amber-100 text-amber-600 hover:bg-amber-100',
            )}
          >
            <Star size={15} className={cn(starred && 'fill-amber-500 text-amber-500')} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('inbox.assignConversation')}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-sand-100"
              >
                <UserPlus size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44 rounded-lg">
              {ASSIGNEES.map((m) => (
                <DropdownMenuItem key={m} className="cursor-pointer" onSelect={() => onAssign(m)}>
                  {t('inbox.assignTo', { member: m })}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('inbox.moreActions')}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-sand-100"
              >
                <MoreHorizontal size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44 rounded-lg">
              <DropdownMenuItem
                className="cursor-pointer"
                disabled={!conv.leadId}
                title={!conv.leadId ? t('inbox.noLinkedLead') : undefined}
                onSelect={onView360}
              >{t('inbox.viewCustomer360')}</DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer" onSelect={onMarkUnread}>{t('inbox.markUnread')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer" onSelect={onArchive}>{t('inbox.archiveConversation')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* 消息流 */}
      <div ref={scrollRef} data-lenis-prevent className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[720px] flex-col gap-3.5">
          <TimeDivider label={t('inbox.todayAtTime', { time: '10:24' })} />
          {messages.map((m, i) => {
            if (m.from === 'system') return <SystemEvent key={m.id} text={m.text ?? ''} index={i} />
            if (m.from === 'me') return <MeBubble key={m.id} msg={m} index={i} />
            return (
              <CustomerBubble key={m.id} msg={m} index={i} showTranslated={showTranslated} language={conv.language} />
            )
          })}
          <AutonomousReplyRunsPanel
            runs={autonomousReplyRuns}
            status={autonomousReplyRunsStatus}
            errorMessage={autonomousReplyRunsError}
          />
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
                expanded={suggestionExpanded}
                onToggleExpanded={onToggleSuggestionExpanded}
                tone={tone}
                onToneChange={onToneChange}
                nonce={nonce}
                regenerating={regenerating}
                onRegenerate={onRegenerate}
                onAdopt={onAdopt}
                onEdit={onEditDraft}
                onDismiss={onDismissSuggestion}
                readOnly={!canReply}
              />
            ) : (
              <SuggestionCollapsed key="collapsed" onGenerate={onGenerateSuggestion} readOnly={!canReply} />
            )}
          </AnimatePresence>
          {!canReply && (
            <p className="text-caption text-sand-500">{t('inbox.adminOnlyNoReply')}</p>
          )}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label={t('inbox.selectedAttachments')}>
              {attachments.map((file, index) => (
                <div
                  key={`${file.name}-${file.size}-${file.lastModified}`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-sand-200 bg-sand-50 px-2 py-1 text-caption text-sand-700"
                >
                  {file.type.startsWith('image/') ? <Image size={12} /> : <FileText size={12} />}
                  <span className="max-w-48 truncate" title={file.name}>{file.name}</span>
                  <span className="shrink-0 font-mono text-[10px] text-sand-400">{formatAttachmentSize(file.size)}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(index)}
                    aria-label={t('inbox.removeAttachment', { file: file.name })}
                    className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-sand-400 hover:bg-sand-200 hover:text-sand-700"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <div className="flex gap-0.5 pb-1">
              <input
                ref={documentInputRef}
                type="file"
                multiple
                accept={DOCUMENT_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? [])
                  if (files.length) onAddAttachments(files, 'document')
                  event.currentTarget.value = ''
                }}
              />
              <button
                type="button"
                aria-label={t('inbox.addAttachment')}
                title={t(canAttach ? 'inbox.addAttachmentFromLocalOrLibrary' : 'inbox.channelNoAttachments')}
                disabled={!canAttach}
                onClick={() => { setAssetPickerKind(undefined); setAssetPickerOpen(true) }}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-100"
              >
                <Paperclip size={15} />
              </button>
              <input
                ref={imageInputRef}
                type="file"
                multiple
                accept={IMAGE_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? [])
                  if (files.length) onAddAttachments(files, 'image')
                  event.currentTarget.value = ''
                }}
              />
              <button
                type="button"
                aria-label={t('inbox.addImage')}
                title={t(canAttach ? 'inbox.addImageFromLocalOrLibrary' : 'inbox.channelNoAttachments')}
                disabled={!canAttach}
                onClick={() => { setAssetPickerKind('IMAGE'); setAssetPickerOpen(true) }}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-100"
              >
                <Image size={15} />
              </button>
            </div>
            <textarea
              value={input}
              disabled={!canReply}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  if (!sending) onSend()
                }
              }}
              rows={2}
              placeholder={t('inbox.replyPlaceholder')}
              className="max-h-32 flex-1 resize-none rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-800 placeholder:text-sand-400 focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
            />
            <button
              type="button"
              onClick={onSend}
              disabled={sending || !canReply || (!input.trim() && attachments.length === 0)}
              aria-label={t(sending ? 'inbox.sending' : 'inbox.send')}
              aria-busy={sending}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md bg-pine-800 text-white transition-colors duration-fast hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {sending ? <Loader2 size={15} className="animate-spin" /> : <SendHorizontal size={15} />}
            </button>
          </div>
        </div>
      </div>
      <ComposerAssetPicker
        open={assetPickerOpen}
        kind={assetPickerKind}
        onClose={() => setAssetPickerOpen(false)}
        onPickLocal={() => assetPickerKind === 'IMAGE' ? imageInputRef.current?.click() : documentInputRef.current?.click()}
        onSelect={(file, asset) => {
          onAddAttachments([file], asset.kind === 'IMAGE' ? 'image' : asset.kind === 'VIDEO' ? 'video' : 'document')
          if (asset.workflowRunId) void bindConversationAssetWorkflow(conv.conversationId, asset.workflowRunId).catch(() => undefined)
        }}
      />
    </section>
  )
}

function displayText(
  source: string,
  presentation: LocalizedInboxText | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  return presentation ? t(presentation.key, presentation.vars) : source
}
