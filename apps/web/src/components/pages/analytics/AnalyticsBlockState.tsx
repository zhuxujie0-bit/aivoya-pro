import { Database, Loader2, TriangleAlert } from 'lucide-react'
import { EmptyState } from '@/components/shared'
import { useLanguage } from '@/i18n/LanguageProvider'

export function AnalyticsLoading() {
  const { t } = useLanguage()
  return (
    <div className="flex items-center justify-center gap-2 px-6 py-12 text-body-sm text-sand-500">
      <Loader2 size={16} className="animate-spin" />
      {t('analytics.loadingRealData')}
    </div>
  )
}

export function AnalyticsUnavailable({ message }: { message?: string }) {
  const { t } = useLanguage()
  return <EmptyState icon={TriangleAlert} title={t('analytics.dataUnavailable')} description={message ?? t('analytics.unavailableRetry')} />
}

export function AnalyticsNoSource({ description }: { description: string }) {
  const { t } = useLanguage()
  return <EmptyState icon={Database} title={t('analytics.noDataSource')} description={description} />
}
