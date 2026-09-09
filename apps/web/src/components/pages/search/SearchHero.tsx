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
      <motion.div layout="position" className={cn('mx-auto w-full max-w-[760px]', compact ? 'px-4 py-3 sm:px-5' : 'px-4 py-6 sm:px-8 sm:py-8')}>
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
            'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-lg border border-sand-300 bg-white p-2 transition-shadow focus-within:border-pine-600 focus-within:ring-2 focus-within:ring-pine-600/20 sm:flex sm:py-0 sm:pl-3',
            compact ? 'sm:h-11' : 'sm:h-16',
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
              'min-h-8 min-w-0 flex-1 bg-transparent text-sand-800 placeholder:text-sand-400 focus:outline-none',
              compact ? 'text-sm' : 'text-[15px]',
            )}
          />
          <button
            type="button"
            onClick={onGenerate}
            disabled={disabled || value.trim().length === 0}
            className={cn(
              'group col-span-2 inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-pine-700 bg-pine-800 text-sm font-semibold text-white shadow-sm transition-colors duration-fast hover:border-pine-600 hover:bg-pine-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-2 active:bg-pine-900 disabled:cursor-not-allowed disabled:border-sand-300 disabled:bg-sand-200 disabled:text-sand-600 disabled:shadow-none sm:w-auto',
              compact ? 'h-9 px-3 sm:h-8' : 'h-11 px-5',
            )}
          >
            {t('search.generateStrategy')}
            <ArrowRight size={16} className="shrink-0 transition-transform duration-fast motion-safe:group-hover:translate-x-0.5" />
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
