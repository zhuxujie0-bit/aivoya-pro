import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, Database, FileSearch, Gauge, Linkedin, ListFilter, Radar, Search as SearchIcon, SquareCode, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SEARCH_STATS } from './data'
import { buildProgressCounterCopy } from './search-progress-copy'
import { liveSearchProgressView, type SearchJobProgressSnapshot } from '@/lib/search-leads/search-job-progress'

interface StepDef {
  label: string
  icon: LucideIcon
  /** 该步耗时（ms） */
  duration: number
}

const STEPS: readonly StepDef[] = [
  { label: '解析需求', icon: FileSearch, duration: 700 },
  { label: '生成检索式', icon: SquareCode, duration: 800 },
  { label: '多源并行检索', icon: Radar, duration: 2000 },
  { label: '去重与画像补全', icon: ListFilter, duration: 900 },
  { label: '匹配评分', icon: Gauge, duration: 1000 },
]

const SOURCE_PULSE: readonly { icon: LucideIcon; label: string }[] = [
  { icon: Database, label: '买家信号' },
  { icon: SearchIcon, label: '公开核验' },
  { icon: Database, label: '联系人补全' },
  { icon: Linkedin, label: 'LinkedIn' },
]

interface SearchProgressProps {
  onComplete: () => void
  onCancel: () => void
  liveMode?: boolean
  statusMessage?: string
  liveProgress?: SearchJobProgressSnapshot
}

/** 搜索执行进度（search.md Section 3：5 步横向进度 + 实时计数 + 剩余时间） */
export function SearchProgress({ onComplete, onCancel, liveMode = false, statusMessage, liveProgress }: SearchProgressProps) {
  const [activeStep, setActiveStep] = useState(0)
  const [found, setFound] = useState(0)
  const [deduped, setDeduped] = useState(0)
  const [remain, setRemain] = useState<number>(SEARCH_STATS.remainSeconds)
  const doneRef = useRef(false)
  const [now, setNow] = useState(() => new Date())

  /* 步骤推进 */
  useEffect(() => {
    const timers: number[] = []
    let acc = 0
    STEPS.forEach((s, i) => {
      acc += s.duration
      timers.push(window.setTimeout(() => setActiveStep(liveMode ? Math.min(i + 1, STEPS.length - 1) : i + 1), acc))
    })
    if (!liveMode) {
      timers.push(
        window.setTimeout(() => {
          if (!doneRef.current) {
            doneRef.current = true
            onComplete()
          }
        }, acc + 600),
      )
    }
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [liveMode, onComplete])

  /* The countdown is derived from the most recent server update, then ticks
     locally until the next real update arrives. */
  useEffect(() => {
    if (!liveMode || !liveProgress) return undefined
    setNow(new Date())
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [liveMode, liveProgress])

  /* 实时计数（每 400ms 递增）+ 剩余时间（随总进度收敛到 00:00） */
  useEffect(() => {
    if (liveMode) return undefined
    const totalMs = STEPS.reduce((a, s) => a + s.duration, 0) + 600
    const startedAt = performance.now()
    const timer = window.setInterval(() => {
      setFound((v) => Math.min(SEARCH_STATS.found, v + 8 + Math.floor(Math.random() * 9)))
      setDeduped((v) => Math.min(SEARCH_STATS.deduped, v + 1 + Math.floor(Math.random() * 3)))
      const fraction = Math.min(1, (performance.now() - startedAt) / totalMs)
      setRemain(Math.round(SEARCH_STATS.remainSeconds * (1 - fraction)))
    }, 400)
    return () => window.clearInterval(timer)
  }, [liveMode])

  const fallbackCounterCopy = buildProgressCounterCopy({
    liveMode,
    found,
    deduped,
    remainSeconds: remain,
  })
  const liveView = liveMode && liveProgress ? liveSearchProgressView(liveProgress, now) : undefined
  const visibleActiveStep = liveView?.activeStep ?? activeStep
  const counterCopy = liveView ?? fallbackCounterCopy
  const detailMessage = liveView?.detail ?? statusMessage

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8, height: 0, overflow: 'hidden', marginBottom: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="mb-4 mt-4 rounded-lg border border-sand-200 bg-white px-6 py-4 shadow-card"
    >
      <div className="flex items-center gap-6">
        {/* 5 步进度 */}
        <ol className="flex min-w-0 flex-1 items-center">
          {STEPS.map((step, i) => {
            const done = i < visibleActiveStep
            const active = i === visibleActiveStep
            const Icon = step.icon
            return (
              <li key={step.label} className={cn('flex items-center', i < STEPS.length - 1 && 'min-w-0 flex-1')}>
                <div className="flex shrink-0 flex-col items-center gap-1.5">
                  <span
                    className={cn(
                      'relative flex h-7 w-7 items-center justify-center rounded-full',
                      done && 'bg-success text-white',
                      active && 'bg-amber-100 text-amber-600',
                      !done && !active && 'bg-sand-100 text-sand-400',
                    )}
                  >
                    {active && (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-30" />
                    )}
                    {done ? <Check size={13} strokeWidth={3} /> : <Icon size={13} />}
                  </span>
                  <span
                    className={cn(
                      'whitespace-nowrap text-caption',
                      done && 'text-sand-600',
                      active && 'font-medium text-amber-600',
                      !done && !active && 'text-sand-400',
                    )}
                  >
                    {step.label}
                  </span>
                  {/* 多源能力轮流脉冲（进行中节点下方） */}
                  {active && i === 2 && (
                    <span className="flex items-center gap-1.5">
                      {SOURCE_PULSE.map((s, j) => (
                        <motion.span
                          key={s.label}
                          title={s.label}
                          animate={{ opacity: [0.25, 1, 0.25] }}
                          transition={{ duration: 1.2, repeat: Infinity, delay: 0.3 * j, ease: 'easeInOut' }}
                          className="flex h-5 w-5 items-center justify-center rounded-md bg-pine-50 text-pine-600"
                        >
                          <s.icon size={11} />
                        </motion.span>
                      ))}
                    </span>
                  )}
                </div>
                {i < STEPS.length - 1 && (
                  <div className="mx-2 mb-6 h-px min-w-4 flex-1 bg-sand-200">
                    <motion.div
                      className="h-full bg-pine-600"
                      initial={{ width: 0 }}
                      animate={{ width: done || active ? '100%' : 0 }}
                      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ol>

        {/* 右侧实时计数 */}
        <div className="flex shrink-0 flex-col items-end gap-1 border-l border-sand-200 pl-6">
          <p className="font-mono text-caption text-sand-700">{counterCopy.primary}</p>
          <p className="font-mono text-caption text-sand-500">{counterCopy.secondary}</p>
          {detailMessage && (
            <p className="max-w-[260px] text-right text-caption text-sand-500">
              {detailMessage}
            </p>
          )}
          <button
            type="button"
            onClick={onCancel}
            className="mt-0.5 inline-flex cursor-pointer items-center gap-1 text-caption text-sand-400 transition-colors duration-fast hover:text-danger"
          >
            <X size={11} />
            取消搜索
          </button>
        </div>
      </div>
    </motion.section>
  )
}
