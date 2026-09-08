import { AnalyticsNoSource } from './AnalyticsBlockState'
import { useLanguage } from '@/i18n/LanguageProvider'

export function AttributionFlow() {
  const { t } = useLanguage()
  return <AnalyticsNoSource description={t('analytics.attributionNoSource')} />
}
