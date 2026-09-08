import { useState } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { Compass, FileEdit, Lightbulb, Loader2, MailSearch, MessageSquareReply, RefreshCw, Send } from 'lucide-react'
import { toast } from 'sonner'
import { EvidenceChip } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useGrowthSuggestions } from './useGrowthSuggestions'
import type { GrowthSuggestionDto, GrowthSuggestionType } from '@/lib/growth/client'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'

/** 建议类型 → 图标 + chip 配色（视觉沿用原 mock 卡片）。 */
const TYPE_STYLE: Record<GrowthSuggestionType, { icon: LucideIcon; chipClass: string }> = {
  市场窗口: { icon: Compass, chipClass: 'bg-amber-100 text-amber-600' },
  内容优化: { icon: FileEdit, chipClass: 'bg-pine-100 text-pine-700' },
  线索补全: { icon: MailSearch, chipClass: 'bg-danger-bg text-danger' },
  触达优化: { icon: Send, chipClass: 'bg-pine-100 text-pine-700' },
  响应提醒: { icon: MessageSquareReply, chipClass: 'bg-amber-100 text-amber-600' },
}

const TYPE_LABEL_KEYS: Partial<Record<GrowthSuggestionType, string>> = {
  市场窗口: 'dashboard.suggestionTypeMarketWindow',
  内容优化: 'dashboard.suggestionTypeContentOptimization',
  线索补全: 'dashboard.suggestionTypeLeadEnrichment',
  触达优化: 'dashboard.suggestionTypeOutreachOptimization',
  响应提醒: 'dashboard.suggestionTypeResponseReminder',
}

/**
 * AI 增长建议（dashboard.md §5）：复盘 Agent 基于近 30 天真实经营数据产出的建议卡。
 * 无编造：数据来自 /api/v1/growth-suggestions；空/失败时给出真实空态，采纳为真实跳转。
 */
export function AiSuggestions() {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const { loading, generating, suggestions, error, regenerate } = useGrowthSuggestions()
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({})

  const adopt = (s: GrowthSuggestionDto) => {
    navigate(s.primaryRoute)
    toast.success(t('dashboard.suggestionOpened', { title: s.title }), { description: t('dashboard.suggestionTraceable') })
  }

  const onSecondary = (s: GrowthSuggestionDto) => {
    if (s.secondaryAction === 'navigate') {
      navigate(s.primaryRoute)
      return
    }
    setDismissed((prev) => ({ ...prev, [s.id]: true }))
  }

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-3 rounded-lg border border-sand-200 bg-white p-5 shadow-card">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-2 h-8 w-28" />
          </div>
        ))}
      </div>
    )
  }

  const visible = suggestions.filter((s) => !dismissed[s.id])

  if (visible.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-sand-300 bg-white px-6 py-10 text-center">
        <Lightbulb size={22} className="text-sand-400" />
        <div>
          <p className="text-body-sm font-medium text-sand-800">
            {generating ? t('dashboard.suggestionsGenerating') : t('dashboard.suggestionsEmpty')}
          </p>
          <p className="mt-1 text-caption text-sand-500">
            {error
              ? error
              : generating
                ? t('dashboard.suggestionsDataBasis')
                : t('dashboard.suggestionsInsufficientData')}
          </p>
        </div>
        <Button size="sm" variant="outline" className="border-sand-300" disabled={generating} onClick={regenerate}>
          {generating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          {generating ? t('dashboard.generating') : t('dashboard.generateOnce')}
        </Button>
      </div>
    )
  }

  return (
    <div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <AnimatePresence initial={false}>
          {visible.map((s, i) => {
            const hasKnownType = Object.prototype.hasOwnProperty.call(TYPE_STYLE, s.type)
            const style = hasKnownType ? TYPE_STYLE[s.type] : TYPE_STYLE.市场窗口
            const typeLabelKey = hasKnownType ? TYPE_LABEL_KEYS[s.type] : undefined
            const Icon = style.icon
            return (
              <motion.div
                key={s.id}
                layout
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.3 }}
                exit={{ opacity: 0, x: 24, transition: { duration: 0.25 } }}
                transition={{ duration: 0.4, delay: i * 0.08, ease: [0.16, 1, 0.3, 1] }}
                className="flex flex-col rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-colors duration-base"
              >
                <div className="flex items-center gap-2">
                  <motion.span
                    initial={{ scale: 0.9 }}
                    whileInView={{ scale: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.3, ease: [0.34, 1.56, 0.64, 1] }}
                    className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium', style.chipClass)}
                  >
                    <Icon size={11} />
                    {typeof typeLabelKey === 'string' ? t(typeLabelKey) : s.type}
                  </motion.span>
                  <EvidenceChip count={s.evidenceCount} />
                </div>

                <h4 className="mt-3 text-body-sm font-semibold leading-5 text-sand-900">{s.title}</h4>
                <p className="mt-1.5 line-clamp-2 text-caption leading-relaxed text-sand-600">{s.desc}</p>

                <p className="mt-3 font-mono text-caption font-medium text-sand-700">
                  <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" />
                  {s.dataPoint}
                </p>

                <div className="mt-4 flex items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    onClick={() => adopt(s)}
                    className="bg-pine-800 text-white hover:bg-pine-700"
                  >
                    {s.primaryLabel}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-sand-600"
                    onClick={() => onSecondary(s)}
                  >
                    {s.secondaryLabel}
                  </Button>
                </div>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
      {generating && (
        <p className="mt-3 inline-flex items-center gap-1.5 text-caption text-sand-500">
          <Loader2 size={12} className="animate-spin" />
          {t('dashboard.suggestionsRefreshing')}
        </p>
      )}
    </div>
  )
}
