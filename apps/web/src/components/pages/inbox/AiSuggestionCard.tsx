import { useEffect, useId, useMemo, useState } from 'react'
import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import type { ReactNode } from 'react'
import { EvidenceChip } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'
import { getInboxPresentation, WARM_CLOSE, type Conversation } from './inbox-data'

export type Tone = '正式' | '简洁' | '关系'
const TONES: readonly Tone[] = [originalText('正式'), originalText('简洁'), originalText('关系')]

const TONE_LABEL_KEYS: Record<Tone, TranslationKey> = {
  [originalText('正式')]: 'inbox.toneFormal',
  [originalText('简洁')]: 'inbox.toneConcise',
  [originalText('关系')]: 'inbox.toneRelationship',
}

const PRODUCT_VAR = originalText('{产品}')

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 语气变换后的段落 */
function tonedParagraphs(conv: Conversation, tone: Tone): string[] {
  const base = [...conv.draft.paragraphs]
  if (tone === originalText('简洁') && base.length > 1) return base.slice(0, -1)
  if (tone === originalText('关系')) {
    const close = WARM_CLOSE[conv.language]
    return close ? [...base, close] : base
  }
  return base
}

/** {产品} 变量高亮 */
function renderVars(text: string): ReactNode {
  if (!text.includes(PRODUCT_VAR)) return text
  const parts = text.split(PRODUCT_VAR)
  return parts.map((p, i) => (
    <span key={i}>
      {p}
      {i < parts.length - 1 && (
        <mark className="rounded bg-amber-200/70 px-1 font-medium text-amber-600">{PRODUCT_VAR}</mark>
      )}
    </span>
  ))
}

function useTypewriter(text: string, nonce: number) {
  const [n, setN] = useState(0)
  useEffect(() => {
    let timer = 0
    const resetTimer = window.setTimeout(() => {
      setN(0)
      timer = window.setInterval(() => {
        setN((prev) => {
          if (prev >= text.length) {
            window.clearInterval(timer)
            return prev
          }
          return Math.min(text.length, prev + 5)
        })
      }, 16)
    }, 0)
    return () => {
      window.clearTimeout(resetTimer)
      if (timer) window.clearInterval(timer)
    }
  }, [text, nonce])
  return { typed: text.slice(0, n), done: n >= text.length }
}

interface AiSuggestionCardProps {
  conv: Conversation
  tone: Tone
  onToneChange: (t: Tone) => void
  /** 重新生成计数器（变化时重新打字） */
  nonce: number
  regenerating: boolean
  onRegenerate: () => void
  onAdopt: (text: string) => void
  onEdit: (text: string) => void
  onDismiss: () => void
  expanded: boolean
  onToggleExpanded: () => void
  readOnly?: boolean
}

/** AI 建议回复卡（inbox.md §2：amber-50 底 + EvidenceChip 证据链 + 打字机 16ms/字符） */
export function AiSuggestionCard({
  conv, tone, onToneChange, nonce, regenerating, onRegenerate, onAdopt, onEdit, onDismiss,
  expanded, onToggleExpanded, readOnly = false,
}: AiSuggestionCardProps) {
  const { t } = useLanguage()
  const presentation = getInboxPresentation(conv)
  const paragraphs = useMemo(() => tonedParagraphs(conv, tone), [conv, tone])
  const fullText = useMemo(() => paragraphs.join('\n\n'), [paragraphs])
  const { typed, done } = useTypewriter(fullText, nonce)
  const typedParas = typed.split('\n\n')
  const contentId = useId()
  const basedOn = presentation?.draftBasedOn
    ? t(presentation.draftBasedOn.key, presentation.draftBasedOn.vars)
    : conv.draft.basedOn
  const evidence = conv.draft.evidence.map((item, index) => {
    const time = presentation?.draftEvidenceTimes?.[index]
    return time ? { ...item, time: t(time.key, time.vars) } : item
  })

  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.4, ease: EASE }}
      className="overflow-hidden"
    >
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
        {/* 标题行 */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={onToggleExpanded}
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md text-left text-sand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
          >
            <Sparkles size={15} className="shrink-0 text-amber-500" />
            <span className="text-body-sm font-semibold">{t('inbox.zhibiSuggestedReply')}</span>
            <ChevronDown size={15} className={cn('shrink-0 text-amber-600 transition-transform duration-fast', expanded && 'rotate-180')} />
            <span className="sr-only">{t(expanded ? 'inbox.collapseSuggestedReply' : 'inbox.expandSuggestedReply')}</span>
          </button>
          <span className="text-caption text-sand-500">{t('inbox.basedOn', { source: basedOn })}</span>
          <EvidenceChip items={evidence} />
          {expanded && (
            <div className="ml-auto flex items-center gap-1.5">
              {/* 语气 segmented */}
              <div className="flex rounded-md border border-sand-300 bg-white p-0.5">
                {TONES.map((toneOption) => (
                  <button
                    key={toneOption}
                    type="button"
                    disabled={readOnly}
                    onClick={() => onToneChange(toneOption)}
                    className={cn(
                      'cursor-pointer rounded px-2 py-0.5 text-caption transition-colors duration-fast',
                      tone === toneOption ? 'bg-pine-800 font-medium text-white' : 'text-sand-500 hover:text-sand-800',
                    )}
                  >
                    {toneLabel(toneOption, t)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onRegenerate}
                disabled={readOnly || regenerating}
                aria-label={t('inbox.regenerate')}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors duration-fast hover:bg-white hover:text-pine-700 disabled:opacity-50"
              >
                <RefreshCw size={13} className={cn(regenerating && 'animate-spin')} />
              </button>
            </div>
          )}
        </div>

        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              id={contentId}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE }}
              className="overflow-hidden"
            >
              {/* 草稿正文（打字机） */}
              <div className="mt-2.5 flex flex-col gap-2 text-body-sm leading-6 text-sand-800">
                {typedParas.map((p, i) => (
                  <p key={i}>{renderVars(p)}</p>
                ))}
                {!done && <span className="inline-block h-4 w-1.5 animate-caret-blink bg-amber-500" />}
              </div>

              {/* 操作 */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  className="bg-pine-800 text-white hover:bg-pine-700"
                  disabled={readOnly || !done || regenerating}
                  onClick={() => onAdopt(fullText)}
                >
                  {t('inbox.adoptAndSend')}
                </Button>
                <Button size="sm" variant="outline" disabled={readOnly || !done || regenerating} onClick={() => onEdit(fullText)}>
                  {t('inbox.editBeforeSending')}
                </Button>
                <Button size="sm" variant="ghost" className="text-sand-500" disabled={readOnly} onClick={onDismiss}>
                  {t('inbox.dismiss')}
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  )
}

/** AI 辅助关闭 / 已忽略时的折叠态（inbox.md §交互补充） */
export function SuggestionCollapsed({ onGenerate, readOnly = false }: { onGenerate: () => void; readOnly?: boolean }) {
  const { t } = useLanguage()
  return (
    <AnimatePresence>
      <motion.button
        type="button"
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        disabled={readOnly}
        onClick={onGenerate}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-dashed border-amber-300 bg-amber-50/60 px-4 py-2.5 text-body-sm text-amber-600 transition-colors duration-fast hover:bg-amber-50"
      >
        <Sparkles size={14} />
        {t('inbox.generateAiSuggestedReply')}
      </motion.button>
    </AnimatePresence>
  )
}

function toneLabel(tone: string, t: ReturnType<typeof useLanguage>['t']): string {
  return Object.hasOwn(TONE_LABEL_KEYS, tone) ? t(TONE_LABEL_KEYS[tone as Tone]) : tone
}
