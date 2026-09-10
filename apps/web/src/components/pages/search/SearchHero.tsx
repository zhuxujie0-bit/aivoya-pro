import { forwardRef, useId, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { SearchExamples } from './SearchExamples'
import './SearchHero.css'

interface SearchHeroProps {
  value: string
  onChange: (v: string, presetKey?: TranslationKey) => void
  onGenerate: () => void
  /** 生成策略后收起为紧凑卡片（300ms layout 动画） */
  compact: boolean
  disabled?: boolean
}

/** AI 搜索输入 Hero 卡（search.md Section 1） */
export const SearchHero = forwardRef<HTMLTextAreaElement, SearchHeroProps>(function SearchHero(
  { value, onChange, onGenerate, compact, disabled = false },
  inputRef,
) {
  const { t } = useLanguage()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const inputId = useId()
  const hintId = useId()

  useImperativeHandle(inputRef, () => textareaRef.current!, [])

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return

    const resize = () => {
      textarea.style.height = '0px'
      textarea.style.height = `${textarea.scrollHeight}px`
    }
    resize()

    // Reflow long prompts when the viewport changes, without observing our own height updates.
    if (typeof ResizeObserver === 'undefined') return
    let width = textarea.getBoundingClientRect().width
    let resizeFrame = 0
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      cancelAnimationFrame(resizeFrame)
      resizeFrame = requestAnimationFrame(resize)
    })
    observer.observe(textarea)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(resizeFrame)
    }
  }, [value, compact])

  return (
    <motion.section
      layout
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        'min-w-0',
        !compact && 'search-hero-panel rounded-xl border border-[#D6DDD2] bg-[#F3F5EE] px-4 shadow-[0_2px_8px_rgba(20,53,43,0.025)] sm:px-6 xl:px-8',
      )}
    >
      {!compact && (
        <motion.div layout="position">
          <p className="search-hero-eyebrow text-center text-xs font-semibold uppercase tracking-[0.12em] text-[#6B7466]">
            AI Lead Discovery
          </p>
        </motion.div>
      )}

      <motion.div layout="position" className={cn('min-w-0', !compact && 'mx-auto max-w-[936px]')}>
        <label htmlFor={inputId} className="sr-only">
          {t('search.searchBrief')}
        </label>

        {/* 多行输入与操作栏 */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className="overflow-hidden rounded-xl border border-[#8CA398] bg-[#F9FAF5] shadow-[0_2px_5px_rgba(20,53,43,0.06)] transition-shadow focus-within:border-pine-600 focus-within:ring-2 focus-within:ring-pine-600/20"
        >
          <div className={cn('flex items-start gap-3', compact ? 'p-3 sm:px-4' : 'p-4 sm:gap-4 sm:px-5')}>
            <Sparkles size={22} aria-hidden="true" className="mt-1 shrink-0 text-amber-500" />
            <textarea
              id={inputId}
              ref={textareaRef}
              rows={1}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                e.preventDefault()
                if (!disabled && value.trim().length > 0 && !e.repeat) onGenerate()
              }}
              aria-describedby={hintId}
              placeholder={t('search.heroPlaceholder')}
              className={cn(
                'block max-h-56 w-full min-w-0 resize-none overflow-y-auto border-0 bg-transparent p-0 text-sand-800 placeholder:text-sand-400 focus:outline-none',
                compact ? 'min-h-[48px] text-sm leading-6' : 'min-h-[56px] text-base leading-6',
              )}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D5DDCF] bg-[#E8EDE3] px-3 py-2.5 sm:px-4">
            <p id={hintId} className="hidden min-w-[160px] flex-1 text-xs leading-5 text-[#596457] sm:block">
              {t('search.promptKeyboardHint')}
            </p>
            <button
              type="button"
              onClick={onGenerate}
              disabled={disabled || value.trim().length === 0}
              className={cn(
                'group inline-flex min-h-11 w-full shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-lg border border-pine-700 bg-pine-800 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors duration-fast hover:border-pine-600 hover:bg-pine-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-2 active:bg-pine-900 disabled:cursor-not-allowed disabled:border-sand-300 disabled:bg-sand-200 disabled:text-sand-600 disabled:shadow-none sm:ml-auto sm:w-auto',
                compact ? 'px-3 sm:px-4' : 'px-3 sm:px-5',
              )}
            >
              {t('search.generateStrategy')}
              <ArrowRight size={16} aria-hidden="true" className="shrink-0 transition-transform duration-fast motion-safe:group-hover:translate-x-0.5" />
            </button>
          </div>
        </motion.div>

        {/* 快捷搜索示例 */}
        {!compact && <SearchExamples onSelect={onChange} disabled={disabled} />}
      </motion.div>
    </motion.section>
  )
})
