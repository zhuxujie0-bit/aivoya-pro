import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { motion } from 'framer-motion'
import { ArrowUpRight, Pause, Play, RefreshCw } from 'lucide-react'
import { useLanguage } from '@/i18n/LanguageProvider'
import searchMessages from '@/i18n/catalogs/search'
import type { TranslationKey } from '@/i18n/types'
import { QUERY_TEMPLATES } from './data'

const QUERY_PRESETS = [
  { value: QUERY_TEMPLATES[0], labelKey: 'search.queryMexico', countryKey: 'search.countryName.MX' },
  { value: QUERY_TEMPLATES[1], labelKey: 'search.queryUnitedStates', countryKey: 'search.countryName.US' },
  { value: QUERY_TEMPLATES[2], labelKey: 'search.queryUnitedArabEmirates', countryKey: 'search.countryName.AE' },
  { value: QUERY_TEMPLATES[3], labelKey: 'search.queryVietnam', countryKey: 'search.countryName.VN' },
  // New app-owned presets use fixed Chinese request values in both interface languages.
  { value: searchMessages.zh['search.queryGermanyAutomation'], labelKey: 'search.queryGermanyAutomation', countryKey: 'search.countryName.DE' },
  { value: searchMessages.zh['search.queryPolandFurniture'], labelKey: 'search.queryPolandFurniture', countryKey: 'search.countryName.PL' },
  { value: searchMessages.zh['search.queryMexicoPackaging'], labelKey: 'search.queryMexicoPackaging', countryKey: 'search.countryName.MX' },
  { value: searchMessages.zh['search.queryVietnamAppliances'], labelKey: 'search.queryVietnamAppliances', countryKey: 'search.countryName.VN' },
] as const

const PAGE_SIZE = 4
const PAGE_COUNT = QUERY_PRESETS.length / PAGE_SIZE
const ROTATION_INTERVAL = 12_000
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function reducedMotionSnapshot() {
  return typeof window !== 'undefined' && window.matchMedia?.(REDUCED_MOTION_QUERY).matches === true
}

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(REDUCED_MOTION_QUERY)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

interface SearchExamplesProps {
  onSelect: (value: string, presetKey: TranslationKey) => void
  disabled: boolean
}

export function SearchExamples({ onSelect, disabled }: SearchExamplesProps) {
  const { t } = useLanguage()
  const headingId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, reducedMotionSnapshot, () => false)
  const [page, setPage] = useState(0)
  const [manualPause, setManualPause] = useState<boolean | null>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [inView, setInView] = useState(true)
  const paused = manualPause ?? reducedMotion

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting))
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (disabled || paused || hovered || focused || !inView) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      clearTimeout(timer)
      if (document.visibilityState !== 'hidden') {
        timer = setTimeout(() => setPage((current) => (current + 1) % PAGE_COUNT), ROTATION_INTERVAL)
      }
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [disabled, paused, hovered, focused, inView, page])

  const templates = QUERY_PRESETS.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const pauseLabel = t(paused ? 'search.startExampleRotation' : 'search.pauseExampleRotation')
  const controlClass = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#596457] transition-colors hover:bg-[#E8EDE3] hover:text-pine-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'

  return (
    <div
      ref={containerRef}
      role="group"
      aria-labelledby={headingId}
      className="search-hero-examples"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <p id={headingId} className="text-sm font-medium text-[#596457]">{t('search.tryAnExample')}</p>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" className={controlClass} aria-label={pauseLabel} title={pauseLabel} disabled={disabled} onClick={() => setManualPause(!paused)}>
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          </button>
          <button type="button" className={controlClass} aria-label={t('search.nextExamples')} title={t('search.nextExamples')} disabled={disabled} onClick={() => setPage((current) => (current + 1) % PAGE_COUNT)}>
            <RefreshCw size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2" aria-live="off">
        {templates.map((template, slot) => (
          <button
            // Keep the four button nodes stable; only their content rotates.
            key={slot}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(template.value, template.labelKey)}
            className="search-hero-example group flex min-h-[88px] w-full min-w-0 cursor-pointer flex-col items-start rounded-xl border border-[#D3DBCE] bg-[#F9FAF5] text-left transition-[background-color,border-color,box-shadow] duration-fast hover:border-[#8CA398] hover:bg-[#EFF3E9] hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <motion.span key={template.labelKey} initial={reducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="block w-full">
              <span className="flex w-full items-center justify-between gap-3 text-base font-semibold leading-5 text-pine-900">
                {t(template.countryKey)}
                <ArrowUpRight size={19} aria-hidden="true" className="shrink-0 text-pine-700 transition-transform duration-fast motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5" />
              </span>
              <span className="mt-1 block text-sm leading-5 text-[#596157]">{t(template.labelKey)}</span>
            </motion.span>
          </button>
        ))}
      </div>
    </div>
  )
}
