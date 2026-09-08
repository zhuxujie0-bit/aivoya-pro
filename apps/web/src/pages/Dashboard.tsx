import { useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import {
  BadgeDollarSign, Boxes, Download, FolderOpen, Inbox, Loader2, Plus,
  Radar, Reply, Send, ShieldCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, SectionCard, WorldMapPanel } from '@/components/shared'
import { fmtNum } from '@/data/mock'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Toaster } from '@/components/ui/sonner'
import { KpiCard } from '@/components/pages/dashboard/KpiCard'
import { GrowthFunnel } from '@/components/pages/dashboard/GrowthFunnel'
import { ChannelDonut } from '@/components/pages/dashboard/ChannelDonut'
import { AgentLiveFeed } from '@/components/pages/dashboard/AgentLiveFeed'
import { TaskOverview } from '@/components/pages/dashboard/TaskOverview'
import { AiSuggestions } from '@/components/pages/dashboard/AiSuggestions'
import { RecentInquiries } from '@/components/pages/dashboard/RecentInquiries'
import { InfoTip } from '@/components/pages/dashboard/InfoTip'
import { useDashboardKpis } from '@/components/pages/dashboard/useDashboardKpis'
import { useDashboardAnalytics } from '@/components/pages/dashboard/useDashboardAnalytics'
import { useAgentRunsPolling } from '@/lib/agent-runs/use-agent-runs'
import { useLanguage } from '@/i18n/LanguageProvider'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const RANGE_LABEL_KEYS: Record<string, string> = {
  today: 'dashboard.rangeToday',
  '7d': 'dashboard.range7Days',
  '30d': 'dashboard.range30Days',
  '90d': 'dashboard.range90Days',
}

type FunnelStage = NonNullable<ReturnType<typeof useDashboardAnalytics>['analytics']>['funnel'][number]

function findFunnelStage(analytics: ReturnType<typeof useDashboardAnalytics>['analytics'], key: string): FunnelStage | null {
  return analytics?.funnel.find((stage) => stage.key === key) ?? null
}

function signedCount(value: number): string {
  return value > 0 ? `+${fmtNum(value)}` : fmtNum(value)
}

function formatMoney(amount: number, currency: string | null): string {
  const code = currency?.toUpperCase() ?? 'USD'
  return code === 'USD' ? `$${fmtNum(Math.round(amount))}` : `${code} ${fmtNum(Math.round(amount))}`
}

function reportNumber(value: number | null | undefined, noData: string): string {
  return value === null || value === undefined ? noData : fmtNum(value)
}

function reportPercent(value: number | null | undefined, noData: string): string {
  return value === null || value === undefined ? noData : `${value.toFixed(1)}%`
}

/** 区块入场（500ms ease-out-expo，stagger 80ms，进入视口触发一次） */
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

export default function Dashboard() {
  const navigate = useNavigate()
  const { locale, t } = useLanguage()
  const session = useWorkspaceSession()
  const currentUserName = session?.displayName
  const [range, setRange] = useState('30d')
  const [compare, setCompare] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { loading: kpiLoading, leadsError, campaignsError, kpis } = useDashboardKpis()
  const dashboardAnalytics = useDashboardAnalytics(range)
  const agentRuns = useAgentRunsPolling({ includeRecent: true, recentLimit: 12 })
  const analytics = dashboardAnalytics.analytics
  const verifiedStage = findFunnelStage(analytics, 'verified')
  const inquiryStage = findFunnelStage(analytics, 'inquiry')
  const deals = analytics?.summary.deals ?? null

  /** 时间范围切换：全页 250ms opacity 0.4→1 过渡刷新。 */
  const onRangeChange = (v: string) => {
    setRange(v)
    setRefreshing(true)
    window.setTimeout(() => setRefreshing(false), 250)
  }

  /** 导出周报(真实):生成 HTML 周报文件并下载到本地 */
  const exportReport = () => {
    if (exporting) return
    setExporting(true)
    try {
      const now = new Date()
      const dateStr = now.toISOString().slice(0, 10)
      const noData = t('dashboard.reportNoData')
      const reportFileName = t('dashboard.reportFileName', { date: dateStr })
      const reportRange = t(RANGE_LABEL_KEYS[range] ?? 'dashboard.range90Days')
      const tenantSuffix = session?.tenantName ? t('dashboard.reportTenantSuffix', { tenant: session.tenantName }) : ''
      const reportVerified = `${reportNumber(dashboardAnalytics.error ? null : verifiedStage?.value, noData)}${verifiedStage?.rateFromPrev !== null && verifiedStage?.rateFromPrev !== undefined ? t('dashboard.reportPassRateSuffix', { rate: reportPercent(verifiedStage.rateFromPrev, noData) }) : ''}`
      const reportInquiries = `${reportNumber(dashboardAnalytics.error ? null : inquiryStage?.value, noData)}${analytics ? t('dashboard.reportPreviousComparison', { value: signedCount(analytics.summary.inquiries.delta) }) : ''}`
      const dealComparison = deals?.deltaPct === null || deals?.deltaPct === undefined
        ? ''
        : t('dashboard.reportDealComparison', { value: `${deals.deltaPct >= 0 ? '+' : ''}${deals.deltaPct.toFixed(1)}` })
      const reportDeals = deals
        ? t(deals.count === 1 ? 'dashboard.reportOneDealSummary' : 'dashboard.reportDealSummary', {
            amount: deals.amount === null ? t('dashboard.reportAmountNoData') : formatMoney(deals.amount, deals.currency),
            count: fmtNum(deals.count),
            comparison: dealComparison,
          })
        : noData
      const reportMarkets = analytics && !dashboardAnalytics.error
        ? t(analytics.markets.length === 1 ? 'dashboard.reportOneMarket' : 'dashboard.reportMarketCount', { count: reportNumber(analytics.markets.length, noData) })
        : noData
      const html = `<!DOCTYPE html><html lang="${locale === 'zh' ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><title>${t('dashboard.reportDocumentTitle', { date: dateStr })}</title>
<style>body{font-family:-apple-system,"PingFang SC",sans-serif;max-width:720px;margin:40px auto;padding:0 24px;color:#1a1a1a;line-height:1.8}h1{font-size:22px;border-bottom:2px solid #265947;padding-bottom:10px}h2{font-size:16px;color:#265947;margin-top:28px}table{border-collapse:collapse;width:100%;font-size:14px}td{border:1px solid #ddd;padding:8px 10px}td:first-child{background:#f6f9f7;font-weight:600;width:40%}.meta{color:#888;font-size:12px}</style></head><body>
<h1>${t('dashboard.reportTitle')}</h1>
<p class="meta">${t('dashboard.reportMeta', { generatedAt: now.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US'), range: reportRange, tenant: tenantSuffix })}</p>
<h2>${t('dashboard.reportCoreMetrics')}</h2>
<table>
<tr><td>${t('dashboard.reportCustomersDiscovered')}</td><td>${reportNumber(leadsError ? null : kpis.leadCount, noData)}</td></tr>
<tr><td>${t('dashboard.verifiedLeads')}</td><td>${reportVerified}</td></tr>
<tr><td>${t('dashboard.reportOutreachThisMonth')}</td><td>${reportNumber(campaignsError ? null : kpis.totalSent, noData)}</td></tr>
<tr><td>${t('dashboard.reportOpenRate')}</td><td>${noData}</td></tr>
<tr><td>${t('dashboard.overallReplyRate')}</td><td>${reportPercent(campaignsError ? null : kpis.replyRate, noData)}</td></tr>
<tr><td>${t('dashboard.activeInquiries')}</td><td>${reportInquiries}</td></tr>
<tr><td>${t('dashboard.dealsThisMonth')}</td><td>${reportDeals}</td></tr>
<tr><td>${t('dashboard.reportMarketsCovered')}</td><td>${reportMarkets}</td></tr>
</table>
<h2>${t('dashboard.reportAgentExecution')}</h2>
<table>
<tr><td>${t('dashboard.tasksExecutedToday')}</td><td>—</td></tr>
<tr><td>${t('dashboard.taskSuccessRate')}</td><td>—</td></tr>
<tr><td>${t('dashboard.reportAverageDuration')}</td><td>—</td></tr>
<tr><td>${t('dashboard.pendingManualReview')}</td><td>—</td></tr>
</table>
<h2>${t('dashboard.reportContentAssets')}</h2>
<table>
<tr><td>${t('dashboard.reportTotal')}</td><td>${noData}</td></tr>
</table>
<p class="meta">${t('dashboard.reportGeneratedBy')}</p>
</body></html>`
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = reportFileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success(t('dashboard.reportDownloaded'), { description: reportFileName })
    } finally {
      setExporting(false)
    }
  }

  return (
    <div>
      <Toaster position="top-right" />

      {/* Section 0 — PageHeader */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <PageHeader
          title={t('dashboard.title')}
          description={currentUserName ? t('dashboard.greeting', { name: currentUserName }) : t('dashboard.accountLoading')}
          actions={
            <>
              <Select value={range} onValueChange={onRangeChange}>
                <SelectTrigger className="h-9 w-[112px] border-sand-300 bg-white text-body-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="today">{t('dashboard.rangeToday')}</SelectItem>
                  <SelectItem value="7d">{t('dashboard.range7Days')}</SelectItem>
                  <SelectItem value="30d">{t('dashboard.range30Days')}</SelectItem>
                  <SelectItem value="90d">{t('dashboard.range90Days')}</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="outline" className="border-sand-300 bg-white" onClick={exportReport} disabled={exporting}>
                {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                {t('dashboard.exportWeeklyReport')}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="bg-pine-800 text-white hover:bg-pine-700">
                    <Plus size={15} />
                    {t('dashboard.newGrowthTask')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44 rounded-lg">
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/search')}>
                    <Radar size={14} className="text-agent-lieying" /> {t('dashboard.startCustomerSearch')}
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/products')}>
                    <Boxes size={14} className="text-agent-xiwei" /> {t('dashboard.uploadProductMaterials')}
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/campaigns')}>
                    <Send size={14} className="text-agent-feishu" /> {t('dashboard.createOutreachCampaign')}
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/content')}>
                    <FolderOpen size={14} className="text-agent-zhibi" /> {t('dashboard.generateContent')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
      </motion.div>

      {/* 内容区（时间范围切换时 250ms 刷新过渡） */}
      <motion.div animate={{ opacity: refreshing ? 0.4 : 1 }} transition={{ duration: 0.25 }} className="flex flex-col gap-4">
        {/* Section 1 — KPI 卡片行（6 张） */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          {[
            // 累计发现客户 —— 实时：线索池累计线索数（listTask3Leads）
            <KpiCard
              key="discovered"
              label={t('dashboard.leadPoolCustomers')}
              value={kpis.leadCount ?? 0}
              icon={Radar}
              loading={kpiLoading}
              unavailable={leadsError}
              subline={leadsError ? undefined : t('dashboard.leadPoolCustomerCount')}
              tip={
                leadsError
                  ? t('dashboard.leadServiceUnavailable')
                  : t('dashboard.leadPoolCustomerTip')
              }
            />,
            // 已验证线索 —— analytics 漏斗中的验证级
            <KpiCard
              key="verified"
              label={t('dashboard.verifiedLeads')}
              value={verifiedStage?.value ?? 0}
              icon={ShieldCheck}
              loading={dashboardAnalytics.loading}
              unavailable={Boolean(dashboardAnalytics.error)}
              subline={verifiedStage?.rateFromPrev === null || verifiedStage?.rateFromPrev === undefined ? undefined : t('dashboard.verificationPassRate', { value: verifiedStage.rateFromPrev.toFixed(1) })}
              tip={dashboardAnalytics.error ? t('dashboard.dashboardDataUnavailable') : t('dashboard.verifiedLeadsTip')}
            />,
            // 本月触达 —— 实时：全部活动发送总量（listCampaigns metrics.sent 求和）
            <KpiCard
              key="reached"
              label={t('dashboard.totalOutreachSent')}
              value={kpis.totalSent ?? 0}
              icon={Send}
              loading={kpiLoading}
              unavailable={campaignsError}
              subline={
                campaignsError
                  ? undefined
                  : t(kpis.activeCampaigns === 1 ? 'dashboard.oneActiveCampaign' : 'dashboard.activeCampaignCount', { count: kpis.activeCampaigns ?? 0 })
              }
              tip={
                campaignsError
                  ? t('dashboard.campaignServiceUnavailable')
                  : t('dashboard.totalOutreachSentTip')
              }
            />,
            // 综合回复率 —— 实时：回复数 ÷ 发送数（listCampaigns 聚合）
            <KpiCard
              key="replyRate"
              label={t('dashboard.overallReplyRate')}
              value={kpis.replyRate ?? 0}
              icon={Reply}
              loading={kpiLoading}
              // 接口失败和「一封没发所以算不出」都显示 —；两者都不该显示 0.0%。
              unavailable={campaignsError || kpis.replyRate === null}
              decimals={1}
              suffix="%"
              accent
              subline={
                campaignsError
                  ? undefined
                  : t('dashboard.repliedAndSent', { replied: fmtNum(kpis.totalReplied ?? 0), sent: fmtNum(kpis.totalSent ?? 0) })
              }
              tip={
                campaignsError
                  ? t('dashboard.campaignServiceUnavailable')
                  : kpis.replyRate === null
                    ? t('dashboard.replyRateUnavailableNoOutreach')
                    : t('dashboard.replyRateTip')
              }
            />,
            // 活跃询盘 —— analytics 漏斗中的询盘级
            <KpiCard
              key="inquiries"
              label={t('dashboard.activeInquiries')}
              value={inquiryStage?.value ?? 0}
              icon={Inbox}
              loading={dashboardAnalytics.loading}
              unavailable={Boolean(dashboardAnalytics.error)}
              subline={analytics ? t('dashboard.comparedWithPreviousPeriod', { value: signedCount(analytics.summary.inquiries.delta) }) : undefined}
              tip={dashboardAnalytics.error ? t('dashboard.dashboardDataUnavailable') : t('dashboard.activeInquiriesTip')}
            />,
            // 本月成交 —— analytics 漏斗中的成交级及 Deal 金额摘要
            <KpiCard
              key="deals"
              label={t('dashboard.dealsThisMonth')}
              value={deals?.amount ?? 0}
              icon={BadgeDollarSign}
              loading={dashboardAnalytics.loading}
              unavailable={Boolean(dashboardAnalytics.error) || (deals !== null && deals.amount === null)}
              format={(v) => formatMoney(v, deals?.currency ?? 'USD')}
              subline={deals ? t(deals.count === 1 ? 'dashboard.oneOrderWithComparison' : 'dashboard.orderCountWithComparison', { count: fmtNum(deals.count), comparison: deals.deltaPct === null ? '' : t('dashboard.orderPreviousComparison', { value: `${deals.deltaPct >= 0 ? '+' : ''}${deals.deltaPct.toFixed(1)}` }) }) : undefined}
              tip={dashboardAnalytics.error ? t('dashboard.dashboardDataUnavailable') : deals?.amount === null ? t('dashboard.dealAmountUnavailable') : t('dashboard.dealsTip')}
            />,
          ].map((card, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: i * 0.06, ease: EASE }}
            >
              {card}
            </motion.div>
          ))}
        </div>

        {/* Section 2 — 增长漏斗 + 渠道构成（8:4） */}
        <Section i={1} className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <SectionCard
            className="xl:col-span-2"
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('dashboard.growthFunnelCurrentWindow')}
                <InfoTip text={t('dashboard.growthFunnelDefinition')} />
              </span>
            }
            actions={
              <label className="flex cursor-pointer items-center gap-2 text-caption text-sand-600">
                {t('dashboard.comparedWithLastMonth')}
                <Switch checked={compare} onCheckedChange={setCompare} aria-label={t('dashboard.compareWithLastMonth')} />
              </label>
            }
          >
            <GrowthFunnel
              compare={compare}
              stages={dashboardAnalytics.analytics?.funnel ?? []}
              previous={Object.fromEntries((dashboardAnalytics.analytics?.previousFunnel ?? []).map((stage) => [stage.key, stage.value]))}
              loading={dashboardAnalytics.loading}
              error={dashboardAnalytics.error}
            />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('dashboard.outreachChannelMix')}
                <InfoTip text={t('dashboard.outreachChannelMixDefinition')} />
              </span>
            }
          >
            <ChannelDonut
              slices={dashboardAnalytics.analytics?.channels ?? []}
              loading={dashboardAnalytics.loading}
              error={dashboardAnalytics.error}
            />
          </SectionCard>
        </Section>

        {/* Section 3 — 世界地图客户分布 + Top 市场 */}
        <Section i={2}>
          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('dashboard.customerDistributionMap')}
                <InfoTip text={t('dashboard.customerDistributionMapDefinition')} />
              </span>
            }
            description={t('dashboard.customerDistributionDescription')}
          >
            <WorldMapPanel
              markets={dashboardAnalytics.analytics?.markets ?? []}
              loading={dashboardAnalytics.loading}
              error={dashboardAnalytics.error}
              showList
            />
          </SectionCard>
        </Section>

        {/* Section 4 — AI Agent 实时动态 + 今日任务概况（8:4） */}
        <Section i={3} className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <SectionCard
            className="xl:col-span-2"
            title={
              <span className="inline-flex items-center gap-2">
                {t('dashboard.agentLiveActivity')}
                {!agentRuns.loading && !agentRuns.error && agentRuns.summary !== null && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-pine-50 px-2 py-0.5">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
                    </span>
                    <span className="text-micro text-danger">LIVE</span>
                  </span>
                )}
              </span>
            }
            actions={<InfoTip text={t('dashboard.agentLiveActivityDefinition')} />}
          >
            <AgentLiveFeed items={agentRuns.recent} loading={agentRuns.loading} error={agentRuns.error} />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('dashboard.todayTaskOverview')}
                <InfoTip text={t('dashboard.todayTaskOverviewDefinition')} />
              </span>
            }
          >
            <TaskOverview />
          </SectionCard>
        </Section>

        {/* Section 5 — AI 增长建议 */}
        <Section i={4}>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-h2 text-sand-900">{t('dashboard.aiGrowthSuggestions')}</h2>
              <p className="mt-0.5 text-caption text-sand-600">{t('dashboard.aiGrowthSuggestionsDescription')}</p>
            </div>
            <Button variant="ghost" size="sm" className="text-pine-700" onClick={() => navigate('/agents')}>
              {t('dashboard.allSuggestions')}
            </Button>
          </div>
          <AiSuggestions />
        </Section>

        {/* Section 6 — 最近询盘 */}
        <Section i={5}>
          <SectionCard
            noPadding
            title={
              <span className="inline-flex items-center gap-1.5">
                {t('dashboard.recentInquiries')}
                <InfoTip text={t('dashboard.recentInquiriesDefinition')} />
              </span>
            }
            actions={
              <Button variant="ghost" size="sm" className="text-pine-700" onClick={() => navigate('/inbox')}>
                {t('dashboard.goToUnifiedInbox')}
              </Button>
            }
          >
            <RecentInquiries />
          </SectionCard>
        </Section>
      </motion.div>
    </div>
  )
}
