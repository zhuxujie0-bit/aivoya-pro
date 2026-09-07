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

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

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

function reportNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? '暂无数据' : fmtNum(value)
}

function reportPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? '暂无数据' : `${value.toFixed(1)}%`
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
      const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>Aivoya 增长周报 ${dateStr}</title>
<style>body{font-family:-apple-system,"PingFang SC",sans-serif;max-width:720px;margin:40px auto;padding:0 24px;color:#1a1a1a;line-height:1.8}h1{font-size:22px;border-bottom:2px solid #265947;padding-bottom:10px}h2{font-size:16px;color:#265947;margin-top:28px}table{border-collapse:collapse;width:100%;font-size:14px}td{border:1px solid #ddd;padding:8px 10px}td:first-child{background:#f6f9f7;font-weight:600;width:40%}.meta{color:#888;font-size:12px}</style></head><body>
<h1>Aivoya 增长周报</h1>
<p class="meta">生成时间:${now.toLocaleString('zh-CN')} · 统计范围:${range === 'today' ? '今天' : range === '7d' ? '近 7 天' : range === '30d' ? '近 30 天' : '近 90 天'}${session?.tenantName ? ` · ${session.tenantName}` : ''}</p>
<h2>核心指标</h2>
<table>
<tr><td>累计发现客户</td><td>${reportNumber(leadsError ? null : kpis.leadCount)}</td></tr>
<tr><td>已验证线索</td><td>${reportNumber(dashboardAnalytics.error ? null : verifiedStage?.value)}${verifiedStage?.rateFromPrev !== null && verifiedStage?.rateFromPrev !== undefined ? `(通过率 ${reportPercent(verifiedStage.rateFromPrev)})` : ''}</td></tr>
<tr><td>本月触达</td><td>${reportNumber(campaignsError ? null : kpis.totalSent)}</td></tr>
<tr><td>打开率</td><td>暂无数据</td></tr>
<tr><td>综合回复率</td><td>${reportPercent(campaignsError ? null : kpis.replyRate)}</td></tr>
<tr><td>活跃询盘</td><td>${reportNumber(dashboardAnalytics.error ? null : inquiryStage?.value)}${analytics ? `（较上期 ${signedCount(analytics.summary.inquiries.delta)}）` : ''}</td></tr>
<tr><td>本月成交</td><td>${deals ? `${deals.amount === null ? '金额暂无数据' : formatMoney(deals.amount, deals.currency)} · ${fmtNum(deals.count)} 笔订单${deals.deltaPct === null ? '' : `（较上期 ${deals.deltaPct >= 0 ? '+' : ''}${deals.deltaPct.toFixed(1)}%）`}` : '暂无数据'}</td></tr>
<tr><td>覆盖市场</td><td>${analytics && !dashboardAnalytics.error ? `${reportNumber(analytics.markets.length)} 个国家/地区` : '暂无数据'}</td></tr>
</table>
<h2>AI Agent 执行</h2>
<table>
<tr><td>今日执行任务</td><td>—</td></tr>
<tr><td>任务成功率</td><td>—</td></tr>
<tr><td>平均耗时</td><td>—</td></tr>
<tr><td>待人工审核</td><td>—</td></tr>
</table>
<h2>内容资产</h2>
<table>
<tr><td>总量</td><td>暂无数据</td></tr>
</table>
<p class="meta">本报告由 Aivoya GROWTH OS 自动生成</p>
</body></html>`
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Aivoya增长周报_${dateStr}.html`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success('周报已生成并下载', { description: `Aivoya增长周报_${dateStr}.html` })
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
          title="增长工作台"
          description={currentUserName ? `早安，${currentUserName}` : '正在读取当前账户…'}
          actions={
            <>
              <Select value={range} onValueChange={onRangeChange}>
                <SelectTrigger className="h-9 w-[112px] border-sand-300 bg-white text-body-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="today">今天</SelectItem>
                  <SelectItem value="7d">近 7 天</SelectItem>
                  <SelectItem value="30d">近 30 天</SelectItem>
                  <SelectItem value="90d">近 90 天</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="outline" className="border-sand-300 bg-white" onClick={exportReport} disabled={exporting}>
                {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                导出周报
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="bg-pine-800 text-white hover:bg-pine-700">
                    <Plus size={15} />
                    新建增长任务
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44 rounded-lg">
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/search')}>
                    <Radar size={14} className="text-agent-lieying" /> 发起客户搜索
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/products')}>
                    <Boxes size={14} className="text-agent-xiwei" /> 上传产品资料
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/campaigns')}>
                    <Send size={14} className="text-agent-feishu" /> 创建触达活动
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/content')}>
                    <FolderOpen size={14} className="text-agent-zhibi" /> 生成内容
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
              label="线索池客户"
              value={kpis.leadCount ?? 0}
              icon={Radar}
              loading={kpiLoading}
              unavailable={leadsError}
              subline={leadsError ? undefined : '线索池累计客户数'}
              tip={
                leadsError
                  ? '线索服务暂不可用'
                  : '线索池当前累计客户数（实时来自线索接口）'
              }
            />,
            // 已验证线索 —— analytics 漏斗中的验证级
            <KpiCard
              key="verified"
              label="已验证线索"
              value={verifiedStage?.value ?? 0}
              icon={ShieldCheck}
              loading={dashboardAnalytics.loading}
              unavailable={Boolean(dashboardAnalytics.error)}
              subline={verifiedStage?.rateFromPrev === null || verifiedStage?.rateFromPrev === undefined ? undefined : `验证通过率 ${verifiedStage.rateFromPrev.toFixed(1)}%`}
              tip={dashboardAnalytics.error ? '仪表盘数据暂不可用' : '验证级线索数及通过率（实时来自仪表盘聚合）'}
            />,
            // 本月触达 —— 实时：全部活动发送总量（listCampaigns metrics.sent 求和）
            <KpiCard
              key="reached"
              label="触达发送总量"
              value={kpis.totalSent ?? 0}
              icon={Send}
              loading={kpiLoading}
              unavailable={campaignsError}
              subline={
                campaignsError
                  ? undefined
                  : `进行中活动 ${kpis.activeCampaigns ?? 0} 个`
              }
              tip={
                campaignsError
                  ? '活动服务暂不可用'
                  : '全部触达活动已发送量合计（实时来自活动接口）'
              }
            />,
            // 综合回复率 —— 实时：回复数 ÷ 发送数（listCampaigns 聚合）
            <KpiCard
              key="replyRate"
              label="综合回复率"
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
                  : `回复 ${fmtNum(kpis.totalReplied ?? 0)} · 发送 ${fmtNum(kpis.totalSent ?? 0)}`
              }
              tip={
                campaignsError
                  ? '活动服务暂不可用'
                  : kpis.replyRate === null
                    ? '尚未发送任何触达，无法计算回复率'
                    : '回复率 = 回复数 ÷ 发送数（实时来自活动接口）'
              }
            />,
            // 活跃询盘 —— analytics 漏斗中的询盘级
            <KpiCard
              key="inquiries"
              label="活跃询盘"
              value={inquiryStage?.value ?? 0}
              icon={Inbox}
              loading={dashboardAnalytics.loading}
              unavailable={Boolean(dashboardAnalytics.error)}
              subline={analytics ? `较上期 ${signedCount(analytics.summary.inquiries.delta)}` : undefined}
              tip={dashboardAnalytics.error ? '仪表盘数据暂不可用' : '当前时间窗口的询盘级线索及环比增量（实时来自仪表盘聚合）'}
            />,
            // 本月成交 —— analytics 漏斗中的成交级及 Deal 金额摘要
            <KpiCard
              key="deals"
              label="本月成交"
              value={deals?.amount ?? 0}
              icon={BadgeDollarSign}
              loading={dashboardAnalytics.loading}
              unavailable={Boolean(dashboardAnalytics.error) || (deals !== null && deals.amount === null)}
              format={(v) => formatMoney(v, deals?.currency ?? 'USD')}
              subline={deals ? `${fmtNum(deals.count)} 笔订单${deals.deltaPct === null ? '' : ` · 较上期 ${deals.deltaPct >= 0 ? '+' : ''}${deals.deltaPct.toFixed(1)}%`}` : undefined}
              tip={dashboardAnalytics.error ? '仪表盘数据暂不可用' : deals?.amount === null ? '成交数量可用，但成交金额尚未记录' : '当前时间窗口的成交金额、笔数及环比（实时来自 Deal 聚合）'}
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
                增长漏斗 · 当前窗口
                <InfoTip text="真实口径：Lead→VerificationResult→SendJob→InteractionEvent/Message→Conversation→Deal，逐级转化率见条间标注" />
              </span>
            }
            actions={
              <label className="flex cursor-pointer items-center gap-2 text-caption text-sand-600">
                较上月
                <Switch checked={compare} onCheckedChange={setCompare} aria-label="较上月对比" />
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
                触达渠道构成
                <InfoTip text="当前统计范围内的渠道触达构成及各渠道回复率" />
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
                世界地图客户分布
                <InfoTip text="线索所关联公司的市场分布，动点大小按客户数" />
              </span>
            }
            description="按线索关联公司的国家字段聚合"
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
                AI Agent 实时动态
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
            actions={<InfoTip text="8 类 Agent 的任务动态实时流，点击头像查看 Agent 中心" />}
          >
            <AgentLiveFeed items={agentRuns.recent} loading={agentRuns.loading} error={agentRuns.error} />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                今日任务概况
                <InfoTip text="今日 8 类 Agent 任务执行统计（截至当前）" />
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
              <h2 className="text-h2 text-sand-900">AI 增长建议</h2>
              <p className="mt-0.5 text-caption text-sand-600">由 复盘 Agent 基于近 30 天数据生成 · AI 生成 · 可溯源</p>
            </div>
            <Button variant="ghost" size="sm" className="text-pine-700" onClick={() => navigate('/agents')}>
              全部建议 →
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
                最近询盘
                <InfoTip text="全渠道最新采购意向（统一回复收件箱同步）" />
              </span>
            }
            actions={
              <Button variant="ghost" size="sm" className="text-pine-700" onClick={() => navigate('/inbox')}>
                进入统一回复 →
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
