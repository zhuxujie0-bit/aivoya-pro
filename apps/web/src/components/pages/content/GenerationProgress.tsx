import { useEffect, useMemo, useState } from 'react'

import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import {
  computePhaseStates,
  currentPhase,
  computeWeightedProgress,
  type GenerationCheckpoint,
  type PhaseId,
  type PhaseRenderState,
} from './generation-progress'

const PHASE_LABEL_KEYS: Record<PhaseId, TranslationKey> = {
  EVIDENCE: 'content.phaseEvidence',
  IMAGE_GENERATION: 'content.phaseImageGeneration',
  REGIONAL_COPY: 'content.phaseRegionalCopy',
  LAYOUT: 'content.phaseLayout',
  PDF: 'content.phasePdf',
  MANIFEST: 'content.phaseManifest',
}

const PHASE_DESCRIPTION_KEYS: Record<PhaseId, TranslationKey> = {
  EVIDENCE: 'content.phaseEvidenceDescription',
  IMAGE_GENERATION: 'content.phaseImageGenerationDescription',
  REGIONAL_COPY: 'content.phaseRegionalCopyDescription',
  LAYOUT: 'content.phaseLayoutDescription',
  PDF: 'content.phasePdfDescription',
  MANIFEST: 'content.phaseManifestDescription',
}

interface GenerationProgressProps {
  readonly checkpoints: ReadonlyArray<{ step: string; status: string }>
  /** When the job started, used to render a live mm:ss elapsed timer. Omit to hide the timer. */
  readonly startedAt?: string | Date
  /**
   * When the job last changed. A finished run must measure against this, not against the
   * current clock: reopening a completed job hours later would otherwise report the wall
   * time since it was queued as if the run itself had taken that long.
   */
  readonly finishedAt?: string | Date
  readonly className?: string
}

/**
 * Node-level progress indicator for a content generation job: what step is running, how far along
 * the whole job is, and how long it has been running — so waiting never feels like a black box
 * and stalls are visible. Purely presentational; the caller (e.g. ContentAssetWorkflowDialog)
 * supplies the checkpoints it already polls and never has this component fetch anything itself.
 */
export function GenerationProgress({ checkpoints, startedAt, finishedAt, className }: GenerationProgressProps) {
  const { t } = useLanguage()
  const normalized = useMemo<readonly GenerationCheckpoint[]>(
    () => checkpoints.map(({ step, status }) => ({ step, status })),
    [checkpoints],
  )
  const percent = useMemo(() => computeWeightedProgress(normalized), [normalized])
  const phaseStates = useMemo(() => computePhaseStates(normalized), [normalized])
  const current = useMemo(() => currentPhase(normalized), [normalized])
  const elapsedLabel = useElapsedLabel(startedAt, percent >= 100, finishedAt)

  const headlineLabel = current.phase ? t(PHASE_LABEL_KEYS[current.phase.id]) : t('content.completed')
  const detailLine = current.phase ? phaseDetailLine(current.phase.id, current.state, t) : ''

  return (
    <div className={cn('rounded-lg border border-sand-200 bg-white p-4', className)}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-3xl font-semibold tabular-nums text-sand-900">{percent}%</p>
          <p className="mt-0.5 text-body-sm font-medium text-sand-700">{headlineLabel}</p>
        </div>
        {elapsedLabel && (
          <p className="text-caption tabular-nums text-sand-500" aria-label={t('content.elapsed')}>
            {t('content.elapsedValue', { elapsed: elapsedLabel })}
          </p>
        )}
      </div>

      <div className="mt-4 flex gap-1.5">
        {phaseStates.map(({ phase, state }) => (
          <div
            key={phase.id}
            role="img"
            aria-label={t('content.phaseState', { phase: t(PHASE_LABEL_KEYS[phase.id]), state: phaseStateLabel(state, t) })}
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
            {t(PHASE_LABEL_KEYS[phase.id])}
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

function phaseDetailLine(phaseId: PhaseId, state: PhaseRenderState, t: (key: TranslationKey) => string): string {
  if (state === 'FAILED') return t('content.phaseFailed')
  if (state === 'WAITING') return t('content.waitingForProviderEllipsis')
  return t(PHASE_DESCRIPTION_KEYS[phaseId])
}

function phaseStateLabel(state: PhaseRenderState, t: (key: TranslationKey) => string): string {
  switch (state) {
    case 'DONE': return t('content.completed')
    case 'ACTIVE': return t('content.inProgress')
    case 'WAITING': return t('content.waitingForProvider')
    case 'FAILED': return t('content.failed')
    case 'PENDING': return t('content.pending')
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

function useElapsedLabel(
  startedAt: string | Date | undefined,
  frozen = false,
  finishedAt?: string | Date,
): string {
  const startedAtMs = useMemo(() => toEpochMs(startedAt), [startedAt])
  const finishedAtMs = useMemo(() => toEpochMs(finishedAt), [finishedAt])

  // 当前时间存进 state，由下面的定时器刷新——渲染函数本身不再直接读 Date.now()（react-hooks/purity）。
  const [tickMs, setTickMs] = useState(() => Date.now())

  useEffect(() => {
    // A finished run keeps its final elapsed value; ticking on would grow a meaningless number.
    if (startedAtMs === undefined || frozen) return
    const timer = window.setInterval(() => {
      setTickMs(Date.now())
    }, 1_000)
    return () => window.clearInterval(timer)
  }, [startedAtMs, frozen])

  if (startedAtMs === undefined) return ''
  // Reopening a finished job must report how long the run took, not how long ago it was
  // queued — a 35-second manual was otherwise shown as "95:55" an hour and a half later.
  const endMs = frozen && finishedAtMs !== undefined ? finishedAtMs : tickMs
  return formatElapsed(computeElapsedSeconds(startedAtMs, endMs))
}

function toEpochMs(value: string | Date | undefined): number | undefined {
  if (!value) return undefined
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : undefined
}

function computeElapsedSeconds(startedAtMs: number | undefined, endMs: number): number {
  if (startedAtMs === undefined) return 0
  return Math.max(0, Math.floor((endMs - startedAtMs) / 1_000))
}

function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}
