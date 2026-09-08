import { ArrowRight, CheckCircle2, Clock3, FileSearch, ListChecks, Megaphone, SearchCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { BuyerWorkflowStepViewModel } from './buyer-workflow-adapter'

const STEP_ICONS = {
  search: SearchCheck,
  dossier: FileSearch,
  lead_pool: ListChecks,
  campaign_draft: Megaphone,
} as const

export function BuyerWorkflowStatusStrip({ steps }: { steps: readonly BuyerWorkflowStepViewModel[] }) {
  const { t } = useLanguage()
  if (steps.length === 0) return null

  return (
    <section
      aria-label={t('search.workflowStatusAria')}
      className="mt-4 rounded-lg border border-pine-100 bg-white p-3 shadow-card"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-body-sm font-semibold text-sand-900">{t('search.workflowNextStepsTitle')}</p>
          <p className="text-caption text-sand-600">
            {t('search.workflowNextStepsDescription')}
          </p>
        </div>
        <span className="rounded-full bg-pine-50 px-2.5 py-1 text-caption font-semibold text-pine-700">
          {t('search.workflowDemo')}
        </span>
      </div>
      <ol className="grid gap-2 md:grid-cols-4" aria-label={t('search.workflowStepsAria')}>
        {steps.map((step, index) => {
          const Icon = STEP_ICONS[step.key]
          const isCompleted = step.status === 'completed'
          const isNext = step.status === 'next'
          return (
            <li
              key={step.key}
              className={cn(
                'relative rounded-lg border p-3 transition-colors duration-fast',
                isCompleted && 'border-success/25 bg-success-bg/40',
                isNext && 'border-amber-300 bg-amber-50/45',
                step.status === 'pending' && 'border-sand-200 bg-sand-50',
              )}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                    isCompleted && 'bg-success text-white',
                    isNext && 'bg-amber-500 text-pine-950',
                    step.status === 'pending' && 'bg-white text-sand-400',
                  )}
                >
                  {isCompleted ? <CheckCircle2 size={16} /> : isNext ? <Icon size={16} /> : <Clock3 size={16} />}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-body-sm font-semibold text-sand-900">{t(`search.workflow.${step.key}.title`)}</p>
                    {index < steps.length - 1 && <ArrowRight size={12} className="hidden shrink-0 text-sand-300 md:block" />}
                  </div>
                  <p className="mt-1 line-clamp-2 text-caption text-sand-600">{t(`search.workflow.${step.key}.description`)}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-white px-2 py-0.5 text-caption text-sand-600 shadow-sm">
                      {workflowMeta(step, t)}
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-caption font-semibold',
                        isCompleted && 'bg-success-bg text-success',
                        isNext && 'bg-amber-100 text-amber-700',
                        step.status === 'pending' && 'bg-sand-100 text-sand-500',
                      )}
                    >
                      {isCompleted ? t('search.workflowCompleted') : isNext ? t(`search.workflow.${step.key}.action`) : t('search.workflowPending')}
                    </span>
                  </div>
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function workflowMeta(step: BuyerWorkflowStepViewModel, t: ReturnType<typeof useLanguage>['t']): string {
  const count = step.meta.match(/\d+/u)?.[0]
  if (step.key === 'search' && count) return t('search.workflow.search.meta', { count })
  if (step.key === 'dossier' && count) return t('search.workflow.dossier.meta', { count })
  if (step.key === 'lead_pool') return count ? t('search.workflow.lead_pool.metaCount', { count }) : t('search.workflow.lead_pool.metaEmpty')
  if (step.key === 'campaign_draft') return count ? t('search.workflow.campaign_draft.metaCount', { count }) : t('search.workflow.campaign_draft.metaEmpty')
  return step.meta
}
