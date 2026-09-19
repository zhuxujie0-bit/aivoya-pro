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
  const { t, locale } = useLanguage()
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
          <div key={job.id} className="grid gap-2 border-b border-sand-100 py-3 last:border-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body-sm font-semibold text-sand-900">{job.productName ?? typeLabel(job.type, t)}</span>
                <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{t(STATUS_KEYS[job.status])}</span>
                <span className="font-mono text-caption text-sand-500">{job.progress}%</span>
              </div>
              <p className="mt-1 truncate text-caption text-sand-500">
                {job.sourceFileName ? `${job.sourceFileName} · ` : ''}{typeLabel(job.type, t)} · {formatJobTime(job.updatedAt, locale)}
              </p>
              {job.errorCode ? <p className="mt-1 text-caption text-danger">{t('cx-observability.failureCode')}: {job.errorCode}</p> : null}
            </div>
            <div className="flex items-center gap-3">
              {job.productId && <Link className="text-caption text-pine-700 hover:underline" to={`/products/${job.productId}`}>{t('cx-observability.openProduct')}</Link>}
              {job.assetId && <Link className="text-caption text-pine-700 hover:underline" to={`/content?assetId=${encodeURIComponent(job.assetId)}`}>{t('cx-observability.openAsset')}</Link>}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

// Intl 格式化器构造开销不小，按语言各建一次复用，不在每行任务渲染时 new。
const JOB_TIME_FORMAT: Intl.DateTimeFormatOptions = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }
const JOB_TIME_FORMATTERS = {
  zh: new Intl.DateTimeFormat('zh-CN', JOB_TIME_FORMAT),
  en: new Intl.DateTimeFormat('en-US', JOB_TIME_FORMAT),
}

function formatJobTime(value: string, locale: 'zh' | 'en'): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return JOB_TIME_FORMATTERS[locale].format(date)
}
