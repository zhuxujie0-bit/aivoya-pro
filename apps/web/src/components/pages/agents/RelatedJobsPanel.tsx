import { Link } from 'react-router'
import { Loader2, TriangleAlert } from 'lucide-react'
import type { JobListItem } from '@aivoya/contracts/jobs'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const STATUS_KEYS: Record<JobListItem['status'], TranslationKey> = {
  ACCEPTED: 'cx-observability.statusAccepted',
  QUEUED: 'cx-observability.statusQueued',
  RUNNING: 'cx-observability.statusRunning',
  SUCCEEDED: 'cx-observability.statusSucceeded',
  DEAD: 'cx-observability.statusFailed',
  CANCELLED: 'cx-observability.statusCancelled',
  BLOCKED: 'cx-observability.statusBlocked',
}

function typeLabel(type: string, t: (key: TranslationKey, vars?: Record<string, string | number>) => string): string {
  if (type === 'product.parse.v1') return t('cx-observability.typeProductParse')
  if (type === 'product.prepare-evidence.v2') return t('cx-observability.typeProductEvidence')
  if (type === 'content.generate-text.v1') return t('cx-observability.typeTextAsset')
  if (type.startsWith('content.asset.')) return t('cx-observability.typeContentAsset')
  return t('cx-observability.typeUnknown', { type })
}

export function RelatedJobsPanel({ jobs, loading, error, stale }: {
  jobs: readonly JobListItem[]
  loading: boolean
  error: boolean
  stale: boolean
}) {
  const { t } = useLanguage()
  return (
    <section className="rounded-lg border border-sand-200 bg-white shadow-card" aria-label={t('cx-observability.relatedJobsTitle')}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-200 px-5 py-3.5">
        <div>
          <h3 className="text-h3 text-sand-900">{t('cx-observability.relatedJobsTitle')}</h3>
          <p className="mt-0.5 text-caption text-sand-500">{t('cx-observability.relatedJobsDescription')}</p>
        </div>
        {stale && <span className="flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-caption text-warning"><TriangleAlert size={11} />{t('cx-observability.dataStale')}</span>}
      </header>
      <div className="px-5 py-2">
        {loading && jobs.length === 0 && <p className="flex items-center justify-center gap-2 py-8 text-caption text-sand-500"><Loader2 size={15} className="animate-spin" />{t('cx-observability.loadingRelatedJobs')}</p>}
        {!loading && error && jobs.length === 0 && <p className="py-8 text-center text-caption text-danger">{t('cx-observability.relatedJobsLoadFailed')}</p>}
        {!loading && !error && jobs.length === 0 && <p className="py-8 text-center text-caption text-sand-500">{t('cx-observability.noRelatedJobs')}</p>}
        {jobs.map((job) => (
          <div key={job.id} className="flex flex-wrap items-center gap-2 border-b border-sand-100 py-2.5 last:border-0">
            <span className="min-w-[132px] text-body-sm font-medium text-sand-800">{typeLabel(job.type, t)}</span>
            <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{t(STATUS_KEYS[job.status])}</span>
            <span className="font-mono text-caption text-sand-500">{job.progress}%</span>
            <span className="min-w-0 flex-1 text-caption text-sand-500">{job.errorCode ? `${t('cx-observability.failureCode')}: ${job.errorCode}` : t('cx-observability.noFailureCode')}</span>
            {job.productId && <Link className="text-caption text-pine-700 hover:underline" to={`/products/${job.productId}`}>{t('cx-observability.openProduct')}</Link>}
            {job.assetId && <Link className="text-caption text-pine-700 hover:underline" to={`/content?assetId=${encodeURIComponent(job.assetId)}`}>{t('cx-observability.openAsset')}</Link>}
          </div>
        ))}
      </div>
    </section>
  )
}
