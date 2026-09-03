import { useEffect, useMemo, useState } from 'react'

import { cn } from '@/lib/utils'
import {
  computePhaseStates,
  currentPhase,
  computeWeightedProgress,
  type GenerationCheckpoint,
  type PhaseRenderState,
} from './generation-progress'

interface GenerationProgressProps {
  readonly checkpoints: ReadonlyArray<{ step: string; status: string }>
  /** When the job started, used to render a live mm:ss elapsed timer. Omit to hide the timer. */
  readonly startedAt?: string | Date
  readonly className?: string
}

/**
 * Node-level progress indicator for a content generation job: what step is running, how far along
 * the whole job is, and how long it has been running — so waiting never feels like a black box
 * and stalls are visible. Purely presentational; the caller (e.g. ContentAssetWorkflowDialog)
 * supplies the checkpoints it already polls and never has this component fetch anything itself.
 */
export function GenerationProgress({ checkpoints, startedAt, className }: GenerationProgressProps) {
  const normalized = useMemo<readonly GenerationCheckpoint[]>(
    () => checkpoints.map(({ step, status }) => ({ step, status })),
    [checkpoints],
  )
  const percent = useMemo(() => computeWeightedProgress(normalized), [normalized])
  const phaseStates = useMemo(() => computePhaseStates(normalized), [normalized])
  const current = useMemo(() => currentPhase(normalized), [normalized])
  const elapsedLabel = useElapsedLabel(startedAt, percent >= 100)

  const headlineLabel = current.phase ? current.phase.label : '已完成'
  const detailLine = current.phase ? phaseDetailLine(current.phase.description, current.state) : ''

  return (
    <div className={cn('rounded-lg border border-sand-200 bg-white p-4', className)}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-3xl font-semibold tabular-nums text-sand-900">{percent}%</p>
          <p className="mt-0.5 text-body-sm font-medium text-sand-700">{headlineLabel}</p>
        </div>
        {elapsedLabel && (
          <p className="text-caption tabular-nums text-sand-500" aria-label="已耗时">
            已耗时 {elapsedLabel}
          </p>
        )}
      </div>

      <div className="mt-4 flex gap-1.5">
        {phaseStates.map(({ phase, state }) => (
          <div
            key={phase.id}
            role="img"
            aria-label={`${phase.label}：${phaseStateLabel(state)}`}
            className={cn(
              'h-1.5 flex-1 rounded-full transition-colors',
              phaseBarClassName(state),
            )}
          />
        ))}
      </div>

      <div className="mt-2 flex justify-between text-caption text-sand-400">
        {phaseStates.map(({ phase }) => (
          <span key={phase.id} className="flex-1 truncate text-center first:text-left last:text-right">
            {phase.label}
          </span>
        ))}
      </div>

      {detailLine && (
        <p className={cn(
          'mt-3 text-body-sm',
          current.state === 'FAILED' ? 'text-red-600' : 'text-sand-500',
        )}>
          {detailLine}
        </p>
      )}
    </div>
  )
}

function phaseDetailLine(description: string, state: PhaseRenderState): string {
  if (state === 'FAILED') return '此步骤失败'
  if (state === 'WAITING') return '等待供应商响应…'
  return description
}

function phaseStateLabel(state: PhaseRenderState): string {
  switch (state) {
    case 'DONE': return '已完成'
    case 'ACTIVE': return '进行中'
    case 'WAITING': return '等待供应商响应'
    case 'FAILED': return '失败'
    case 'PENDING': return '待办'
  }
}

function phaseBarClassName(state: PhaseRenderState): string {
  switch (state) {
    case 'DONE': return 'bg-pine-700'
    case 'ACTIVE': return 'bg-pine-500 animate-pulse'
    case 'WAITING': return 'bg-amber-400 animate-pulse'
    case 'FAILED': return 'bg-red-500'
    case 'PENDING': return 'bg-sand-200'
  }
}

function useElapsedLabel(startedAt: string | Date | undefined, frozen = false): string {
  const startedAtMs = useMemo(() => {
    if (!startedAt) return undefined
    const parsed = startedAt instanceof Date ? startedAt.getTime() : new Date(startedAt).getTime()
    return Number.isFinite(parsed) ? parsed : undefined
  }, [startedAt])

  const [, setTick] = useState(0)

  useEffect(() => {
    // A finished run keeps its final elapsed value; ticking on would grow a meaningless number.
    if (startedAtMs === undefined || frozen) return
    const timer = window.setInterval(() => {
      setTick((tick) => tick + 1)
    }, 1_000)
    return () => window.clearInterval(timer)
  }, [startedAtMs, frozen])

  if (startedAtMs === undefined) return ''
  return formatElapsed(computeElapsedSeconds(startedAtMs))
}

function computeElapsedSeconds(startedAtMs: number | undefined): number {
  if (startedAtMs === undefined) return 0
  return Math.max(0, Math.floor((Date.now() - startedAtMs) / 1_000))
}

function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}
