import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Download } from 'lucide-react'
import { PageHeader, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { TrendChart } from '@/components/pages/analytics/TrendChart'
import { CompareFunnel } from '@/components/pages/analytics/CompareFunnel'
import { StageInsights } from '@/components/pages/analytics/StageInsights'
import { ChannelCompare } from '@/components/pages/analytics/ChannelCompare'
import { AttributionFlow } from '@/components/pages/analytics/AttributionFlow'
import { ValuePointRank } from '@/components/pages/analytics/ValuePointRank'
import { MarketHeat } from '@/components/pages/analytics/MarketHeat'
import { AbTestBoard } from '@/components/pages/analytics/AbTestBoard'
import { LoopCard } from '@/components/pages/analytics/LoopCard'
import { CampaignPerformance } from '@/components/pages/analytics/CampaignPerformance'
import { InfoTip } from '@/components/pages/analytics/InfoTip'
import { getAnalytics, formatAnalyticsTimestamp } from '@/lib/analytics/client'
import type { AnalyticsDto } from '@/server/analytics-api'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 区块入场（500ms ease-out-expo，stagger 80ms） */
function Section({ i, className, children }: { i: number; className?: string; children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.5, delay: i * 0.08, ease: EASE }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

const RANGE_DAYS: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90 }
const FUNNEL_LABEL_KEYS: Record<AnalyticsDto['funnel'][number]['key'], TranslationKey> = {
  discovered: 'analytics.loopDiscover',
  verified: 'analytics.loopVerify',
  reached: 'analytics.metricReached',
  opened: 'analytics.metricOpened',
  replied: 'analytics.metricReplied',
  inquiry: 'analytics.metricInquiry',
  deal: 'analytics.metricDeal',
}

export default function Analytics() {
  const { locale, t } = useLanguage()
  const [range, setRange] = useState('30d')
  const [compare, setCompare] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [analytics, setAnalytics] = useState<AnalyticsDto | null>(null)
  const [analyticsError, setAnalyticsError] = useState<{ message: string; localFallback: boolean } | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(true)
  const rangeDays = RANGE_DAYS[range] ?? 30

  useEffect(() => {
    const controller = new AbortController()
    void getAnalytics(range, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) setAnalytics(result.analytics)
      else setAnalyticsError({ message: result.message, localFallback: result.localFallback === true })
      setAnalyticsLoading(false)
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setAnalyticsError(error instanceof Error
          ? { message: error.message, localFallback: false }
          : { message: '', localFallback: true })
        setAnalyticsLoading(false)
      }
    })
    return () => controller.abort()
  }, [range])

  /** 时间范围切换：驱动 CampaignPerformance 重新拉取 + 按 createdAt 过滤；250ms 为纯视觉过渡。 */
  const onRangeChange = (v: string) => {
    setRange(v)
    setAnalyticsLoading(true)
    setAnalyticsError(null)
    setAnalytics(null)
    setRefreshing(true)
    window.setTimeout(() => setRefreshing(false), 250)
  }

  const analyticsErrorMessage = analyticsError
    ? analyticsError.localFallback ? t('analytics.unavailableRetry') : analyticsError.message
    : null

  return (
    <div>
      {/* Section 0 — PageHeader */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <PageHeader
          title={t('analytics.title')}
          description={analytics
            ? t('analytics.updatedAtSource', { timestamp: formatAnalyticsTimestamp(analytics.lastUpdatedAt, locale) })
            : analyticsError ? t('analytics.dataUnavailable') : t('analytics.readingRealData')}
          actions={
            <>
              <label className="flex cursor-pointer items-center gap-2 text-caption text-sand-600">
                {t('analytics.comparePreviousPeriod')}
                <Switch checked={compare} onCheckedChange={setCompare} aria-label={t('analytics.comparePreviousPeriod')} />
              </label>
              <Select value={range} onValueChange={onRangeChange}>
                <SelectTrigger className="h-9 w-[112px] border-sand-300 bg-white text-body-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="7d">{t('analytics.range7Days')}</SelectItem>
                  <SelectItem value="30d">{t('analytics.range30Days')}</SelectItem>
                  <SelectItem value="90d">{t('analytics.range90Days')}</SelectItem>
                </SelectContent>
              </Select>
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={0} className="inline-flex">
                      <Button variant="outline" className="border-sand-300 bg-white" disabled>
                        <Download size={15} />
                        {t('analytics.exportPdf')}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="bg-pine-950 text-caption text-white">
                    {t('analytics.comingSoon')}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </>
          }
        />
      </motion.div>

      {/* 内容区（时间范围切换时 250ms 刷新过渡） */}
      <motion.div animate={{ opacity: refreshing ? 0.4 : 1 }} transition={{ duration: 0.25 }} className="flex flex-col gap-4">
        {/* Section 1a — 活动效果总览（真实数据：由 listCampaigns() 派生） */}
        <Section i={0}>
          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.campaignOverview')}
                <InfoTip text={t('analytics.campaignOverviewTip')} />
              </span>
            }
          >
            <CampaignPerformance rangeDays={rangeDays} />
          </SectionCard>
        </Section>

        {/* Section 1 — 核心趋势（通栏大卡） */}
        <Section i={1}>
          <SectionCard noPadding>
            <div className="p-6">
              <TrendChart points={analytics?.trend ?? null} replyRate={analytics?.loop.replyRate ?? null} previousReplyRate={analytics?.loop.previousReplyRate ?? null} rangeDays={rangeDays} loading={analyticsLoading} error={analyticsErrorMessage} />
            </div>
          </SectionCard>
        </Section>

        {/* Section 2 — 漏斗对比 + 阶段洞察（8:4） */}
        <Section i={2} className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <SectionCard
            className="xl:col-span-2"
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.funnelComparison')}
                <InfoTip text={t('analytics.funnelComparisonTip')} />
              </span>
            }
          >
            <CompareFunnel compare={compare} funnel={analytics?.funnel.map((stage, index) => ({ ...stage, label: t(FUNNEL_LABEL_KEYS[stage.key]), prev: analytics.previousFunnel[index]?.value ?? 0 })) ?? null} loading={analyticsLoading} error={analyticsErrorMessage} />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.stageInsights')}
                <InfoTip text={t('analytics.stageInsightsTip')} />
              </span>
            }
          >
            <StageInsights funnel={analytics?.funnel.map((stage, index) => ({ ...stage, label: t(FUNNEL_LABEL_KEYS[stage.key]), prev: analytics.previousFunnel[index]?.value ?? 0 })) ?? null} loading={analyticsLoading} error={analyticsErrorMessage} />
          </SectionCard>
        </Section>

        {/* Section 3 — 渠道对比 */}
        <Section i={3}>
          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.channelComparison')}
                <InfoTip text={t('analytics.channelComparisonTip')} />
              </span>
            }
          >
            <ChannelCompare channels={analytics?.channels ?? null} loading={analyticsLoading} error={analyticsErrorMessage} />
          </SectionCard>
        </Section>

        {/* Section 4 — 成交归因流 + 价值点排行（7:5） */}
        <Section i={4} className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <SectionCard
            className="xl:col-span-7"
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.dealAttributionFlow')}
                <InfoTip text={t('analytics.dealAttributionFlowTip')} />
              </span>
            }
          >
            <AttributionFlow />
          </SectionCard>

          <SectionCard
            className="xl:col-span-5"
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.topValuePoints')}
                <InfoTip text={t('analytics.topValuePointsTip')} />
              </span>
            }
          >
            <ValuePointRank />
          </SectionCard>
        </Section>

        {/* Section 5 — 市场热力 + 内容 A/B 榜（5:7） */}
        <Section i={5} className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <SectionCard
            className="xl:col-span-5"
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.marketHeat')}
                <InfoTip text={t('analytics.marketHeatTip')} />
              </span>
            }
          >
            <MarketHeat markets={analytics?.markets ?? null} loading={analyticsLoading} error={analyticsErrorMessage} />
          </SectionCard>

          <SectionCard
            className="xl:col-span-7"
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('analytics.abTestBoard')}
                <InfoTip text={t('analytics.abTestBoardTip')} />
              </span>
            }
          >
            <AbTestBoard />
          </SectionCard>
        </Section>

        {/* Section 6 — 数据回流正循环（收官深底大卡） */}
        <Section i={6}>
          <LoopCard loop={analytics?.loop ?? null} loading={analyticsLoading} error={analyticsErrorMessage} />
        </Section>
      </motion.div>
    </div>
  )
}
