import { AnalyticsNoSource } from './AnalyticsBlockState'
import { useLanguage } from '@/i18n/LanguageProvider'

export function AbTestBoard() {
  const { t } = useLanguage()
  return <AnalyticsNoSource description={t('analytics.abTestNoSource')} />
}
