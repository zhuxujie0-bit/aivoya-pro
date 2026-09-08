import { forwardRef } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { QUERY_TEMPLATES } from './data'

const QUERY_PRESETS = [
  { value: QUERY_TEMPLATES[0], labelKey: 'search.queryMexico' },
  { value: QUERY_TEMPLATES[1], labelKey: 'search.queryUnitedStates' },
  { value: QUERY_TEMPLATES[2], labelKey: 'search.queryUnitedArabEmirates' },
  { value: QUERY_TEMPLATES[3], labelKey: 'search.queryVietnam' },
] as const

interface SearchHeroProps {
  value: string
  onChange: (v: string, presetKey?: TranslationKey) => void
  onGenerate: () => void
  /** 生成策略后收起为紧凑条（300ms layout 动画） */
  compact: boolean
  disabled?: boolean
}

/** AI 搜索输入 Hero 卡（search.md Section 1） */
export const SearchHero = forwardRef<HTMLInputElement, SearchHeroProps>(function SearchHero(
  { value, onChange, onGenerate, compact, disabled = false },
  inputRef,
) {
  const { t } = useLanguage()

  return (
    <motion.section
      layout
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="rounded-lg border border-sand-200 bg-white shadow-card"
    >
      <motion.div layout="position" className={cn('mx-auto w-full max-w-[760px]', compact ? 'px-5 py-3' : 'px-8 py-8')}>
        {!compact && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mb-4 text-center text-micro-upper text-sand-500"
          >
            AI Lead Discovery
          </motion.p>
        )}

        {/* 大输入框 + 生成按钮 */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className={cn(
            'flex items-center gap-2 rounded-lg border border-sand-300 bg-white pl-3 pr-2 transition-shadow focus-within:border-pine-600 focus-within:ring-2 focus-within:ring-pine-600/20',
            compact ? 'h-11' : 'h-16',
          )}
        >
          <Sparkles size={compact ? 15 : 18} className="shrink-0 text-amber-500" />
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !disabled && onGenerate()}
            placeholder={t('search.heroPlaceholder')}
            className={cn(
              'min-w-0 flex-1 bg-transparent text-sand-800 placeholder:text-sand-400 focus:outline-none',
              compact ? 'text-body-sm' : 'text-[15px]',
            )}
          />
          <button
            type="button"
            onClick={onGenerate}
            disabled={disabled || value.trim().length === 0}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-pine-800 font-medium text-white transition-colors duration-fast hover:bg-pine-700 disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-600',
              compact ? 'h-8 px-3 text-body-sm' : 'h-11 px-4 text-body-sm',
            )}
          >
            {t('search.generateStrategy')}
            <ArrowRight size={14} />
          </button>
        </motion.div>

        {/* 快捷模板 chips */}
        {!compact && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {QUERY_PRESETS.map((template, i) => (
              <motion.button
                key={template.labelKey}
                type="button"
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.25, ease: [0.34, 1.56, 0.64, 1], delay: 0.15 + 0.05 * i }}
                onClick={() => onChange(template.value, template.labelKey)}
                className="cursor-pointer rounded-full border border-sand-200 bg-sand-50 px-3 py-1.5 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-300 hover:bg-pine-50 hover:text-pine-700"
              >
                {t(template.labelKey)}
              </motion.button>
            ))}
          </div>
        )}
      </motion.div>
    </motion.section>
  )
})
