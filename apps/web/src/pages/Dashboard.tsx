import { useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import {
  ChevronDown, ChevronUp, Download, Loader2,
  Radar, Reply, Send, ShieldCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, SectionCard, WorldMapPanel } from '@/components/shared'
import { fmtNum } from '@/data/mock'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Toaster } from '@/components/ui/sonner'
import { KpiCard } from '@/components/pages/dashboard/KpiCard'
// 收敛改造（2026-09-14）：渠道构成 / AI Agent 实时动态 / AI 增长建议 / 今日任务概况
// 均已隐藏，组件文件保留，未来若要恢复直接取消下面几行注释即可。
// import { GrowthFunnel } from '@/components/pages/dashboard/GrowthFunnel'
// import { ChannelDonut } from '@/components/pages/dashboard/ChannelDonut'
// import { AgentLiveFeed } from '@/components/pages/dashboard/AgentLiveFeed'
// import { TaskOverview } from '@/components/pages/dashboard/TaskOverview'
// import { AiSuggestions } from '@/components/pages/dashboard/AiSuggestions'
import { RecentInquiries } from '@/components/pages/dashboard/RecentInquiries'
import { InfoTip } from '@/components/pages/dashboard/InfoTip'
import { useDashboardKpis } from '@/components/pages/dashboard/useDashboardKpis'
import { useDashboardAnalytics } from '@/components/pages/dashboard/useDashboardAnalytics'
// import { useAgentRunsPolling } from '@/lib/agent-runs/use-agent-runs'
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
  const [exporting, setExporting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  // 世界地图默认折叠（收敛改造：详情下沉到页面底部，默认不占首屏空间）
  const [mapExpanded, setMapExpanded] = useState(false)
  const { loading: kpiLoading, leadsError, campaignsError, kpis } = useDashboardKpis()
  const dashboardAnalytics = useDashboardAnalytics(range)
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
              {/* 「新建增长任务」下拉已删除：四个跳转项与侧栏导航完全重复（收敛改造 2026-09-14）。 */}
            </>
          }
        />
      </motion.div>

      {/* 内容区（时间范围切换时 250ms 刷新过渡） */}
      <motion.div animate={{ opacity: refreshing ? 0.4 : 1 }} transition={{ duration: 0.25 }} className="flex flex-col gap-4">
        {/* Section 1 — KPI 卡片行（4 张，合并原「6 张 KPI + 增长漏斗」，收敛改造 2026-09-14） */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            // 客户库客户 —— 实时：取 /leads/page 的分页总数（只回一页，不拉整表）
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
            // 回复封数（原「综合回复率」改为显示回复封数，收敛改造 2026-09-14）：
            // 样本量小时百分比没有意义（如 16 封邮件的回复率），直接显示回复了几封更诚实。
            // label 复用既有 key dashboard.funnelStageReplied（"回复"/"Replied"），没有新增
            // i18n key；理想文案应为更明确的「已回复封数」，需要协调 i18n 目录后再改。
            <KpiCard
              key="replied"
              label={t('dashboard.funnelStageReplied')}
              value={kpis.totalReplied ?? 0}
              icon={Reply}
              loading={kpiLoading}
              unavailable={campaignsError}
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
            // 隐藏：「活跃询盘」「本月成交」两张 KPI 卡（收敛改造 2026-09-14）。
            // 前期没有真实成交数据来源，显示出来就是编的；漏斗/成交口径仍保留给「导出周报」使用，不在首屏展示。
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

        {/*
         * 隐藏区块（收敛改造 2026-09-14，组件文件均保留，恢复时取消注释即可）：
         * - 增长漏斗 + 渠道构成：漏斗与上面的 KPI 卡片在报同一批数字，已合并为单一卡片行；
         *   渠道构成（ChannelDonut）本身只有 Email 一个上线渠道，饼图没有意义。
         * - AI Agent 实时动态 + 今日任务概况：用户不关心当前是哪个 Agent 在工作；
         *   今日任务概况全部字段恒为「—」（见 TaskOverview.tsx），未接入真实数据源，隐藏。
         * - AI 增长建议：给不出可执行的「今天该优先跟进谁」，保留只会制造噪音。
         */}

        {/* Section 2 — 最近询盘 */}
        <Section i={1}>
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

        {/* Section 3 — 世界地图客户分布 + Top 市场（移到页面底部，默认折叠） */}
        {/*
          第二轮修复：原来只有右侧一个 24px 的 Chevron 图标能点开，命中成本按 Fitts 定律远高于
          整条约 1400px 宽的标题栏。改为整条 header 可点击展开/折叠；Chevron 只保留朝向作为
          纯状态指示，不再单独承担点击。不用 SectionCard 内置的 title/description/actions
          （那条 header 不可点击），改成自绘 header，可点击目标是整条 div，用 role="button" +
          aria-expanded + 键盘 Enter/Space 补齐语义；InfoTip 是嵌在里面的真实 button，单独
          stopPropagation 避免点它时把手风琴也带着切换。
        */}
        <Section i={2}>
          <SectionCard noPadding>
            <div
              role="button"
              tabIndex={0}
              aria-expanded={mapExpanded}
              aria-label={t('dashboard.customerDistributionMap')}
              onClick={() => setMapExpanded((v) => !v)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setMapExpanded((v) => !v)
                }
              }}
              className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 border-b border-sand-200 px-5 py-3.5 text-left transition-colors duration-fast hover:bg-sand-50"
            >
              <div className="min-w-0">
                <h3 className="inline-flex items-center gap-1.5 text-h3 text-sand-900">
                  {t('dashboard.customerDistributionMap')}
                  <span onClick={(event) => event.stopPropagation()}>
                    <InfoTip text={t('dashboard.customerDistributionMapDefinition')} />
                  </span>
                </h3>
                <p className="mt-0.5 text-caption text-sand-600">{t('dashboard.customerDistributionDescription')}</p>
              </div>
              <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-sand-500">
                {mapExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </span>
            </div>
            {mapExpanded && (
              <div className="p-5">
                <WorldMapPanel
                  markets={dashboardAnalytics.analytics?.markets ?? []}
                  loading={dashboardAnalytics.loading}
                  error={dashboardAnalytics.error}
                  showList
                />
              </div>
            )}
          </SectionCard>
        </Section>
      </motion.div>
    </div>
  )
}
