import { motion } from 'framer-motion'
import { formatAnalyticsNumber } from '@/lib/analytics/client'
import { AnalyticsLoading, AnalyticsUnavailable } from './AnalyticsBlockState'
import { useLanguage } from '@/i18n/LanguageProvider'
import { countryDisplayName } from '@/lib/country-normalization'

export interface AnalyticsMarket {
  country: string
  iso: string
  reached: number
  replied: number
  inquiries: number
  replyRate: number | null
}

export function MarketHeat({ markets, loading = false, error = null }: { markets: AnalyticsMarket[] | null; loading?: boolean; error?: string | null }) {
  const { locale, t } = useLanguage()
  if (loading) return <AnalyticsLoading />
  if (error) return <AnalyticsUnavailable message={error} />
  if (!markets) return null
  if (markets.length === 0) return <p className="py-10 text-center text-body-sm text-sand-500">{t('analytics.noMarketRecords')}</p>
  const maxInquiries = Math.max(...markets.map((market) => market.inquiries), 0)
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <thead><tr className="bg-sand-100">
          <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">{t('analytics.headerCountry')}</th>
          <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerReached')}</th>
          <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerReplyRate')}</th>
          <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">{t('analytics.headerInquiries')}</th>
          <th className="rounded-r-md px-3 py-2 text-caption font-medium text-sand-600">{t('analytics.headerHeat')}</th>
        </tr></thead>
        <tbody>{markets.map((market, index) => (
          <motion.tr key={`${market.country}-${market.iso}`} initial={{ opacity: 0, y: 8 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.4 }} transition={{ duration: 0.3, delay: index * 0.06, ease: [0.16, 1, 0.3, 1] }} className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100">
            <td className="px-3 py-2.5"><span className="inline-flex items-center gap-2"><span className="rounded bg-sand-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sand-600">{market.iso || '—'}</span><span className="text-body-sm font-medium text-sand-800">{countryDisplayName(market.iso, locale)}</span></span></td>
            <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{formatAnalyticsNumber(market.reached)}</td>
            <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{market.replyRate === null ? '—' : `${market.replyRate.toFixed(1)}%`}</td>
            <td className="px-2 py-2.5 text-right font-mono text-body-sm font-medium text-sand-900">{market.inquiries}</td>
            <td className="w-[28%] px-3 py-2.5"><span className="block h-1.5 w-full overflow-hidden rounded-full bg-sand-200"><motion.span className="block h-full rounded-full bg-amber-500" initial={{ width: 0 }} whileInView={{ width: maxInquiries > 0 ? `${(market.inquiries / maxInquiries) * 100}%` : 0 }} viewport={{ once: true, amount: 0.4 }} transition={{ duration: 0.7, delay: 0.1 + index * 0.06, ease: [0.16, 1, 0.3, 1] }} /></span></td>
          </motion.tr>
        ))}</tbody>
      </table>
    </div>
  )
}
