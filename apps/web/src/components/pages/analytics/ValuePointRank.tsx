import { AnalyticsNoSource } from './AnalyticsBlockState'
import { useLanguage } from '@/i18n/LanguageProvider'

export function ValuePointRank() {
  const { t } = useLanguage()
  return <AnalyticsNoSource description={t('analytics.valuePointNoSource')} />
}
