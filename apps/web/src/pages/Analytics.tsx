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

export default function Analytics() {
  const [range, setRange] = useState('30d')
  const [compare, setCompare] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [analytics, setAnalytics] = useState<AnalyticsDto | null>(null)
  const [analyticsError, setAnalyticsError] = useState<string | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(true)
  const rangeDays = RANGE_DAYS[range] ?? 30

  useEffect(() => {
    const controller = new AbortController()
    void getAnalytics(range, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) setAnalytics(result.analytics)
      else setAnalyticsError(result.message)
      setAnalyticsLoading(false)
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setAnalyticsError(error instanceof Error ? error.message : '数据暂不可用，请稍后重试。')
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

  return (
    <div>
      {/* Section 0 — PageHeader */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <PageHeader
          title="效果分析"
          description={analytics ? `数据更新于 ${formatAnalyticsTimestamp(analytics.lastUpdatedAt)} · 来源：当前租户数据库` : analyticsError ? '数据暂不可用' : '正在读取真实数据…'}
          actions={
            <>
              <label className="flex cursor-pointer items-center gap-2 text-caption text-sand-600">
                对比上期
                <Switch checked={compare} onCheckedChange={setCompare} aria-label="对比上期" />
              </label>
              <Select value={range} onValueChange={onRangeChange}>
                <SelectTrigger className="h-9 w-[112px] border-sand-300 bg-white text-body-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="7d">近 7 天</SelectItem>
                  <SelectItem value="30d">近 30 天</SelectItem>
                  <SelectItem value="90d">近 90 天</SelectItem>
                </SelectContent>
              </Select>
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={0} className="inline-flex">
                      <Button variant="outline" className="border-sand-300 bg-white" disabled>
                        <Download size={15} />
                        导出报告（PDF）
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="bg-pine-950 text-caption text-white">
                    即将上线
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
                活动效果总览
                <InfoTip text="由活动服务实时汇总：累计发送、平均回复率 / 退信率、进行中活动数与逐活动拆解" />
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
              <TrendChart points={analytics?.trend ?? null} replyRate={analytics?.loop.replyRate ?? null} previousReplyRate={analytics?.loop.previousReplyRate ?? null} loading={analyticsLoading} error={analyticsError} />
            </div>
          </SectionCard>
        </Section>

        {/* Section 2 — 漏斗对比 + 阶段洞察（8:4） */}
        <Section i={2} className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <SectionCard
            className="xl:col-span-2"
            title={
              <span className="inline-flex items-center gap-1.5">
                漏斗对比 · 本期 vs 上期
                <InfoTip text="实条为本期，sand 幻影条为上期；数据按当前租户的线索、触达、互动、会话与成交记录聚合" />
              </span>
            }
          >
            <CompareFunnel compare={compare} funnel={analytics?.funnel.map((stage, index) => ({ ...stage, prev: analytics.previousFunnel[index]?.value ?? 0 })) ?? null} loading={analyticsLoading} error={analyticsError} />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                阶段洞察
                <InfoTip text="基于本期与上期真实漏斗值生成，不使用固定基准或人工结论" />
              </span>
            }
          >
            <StageInsights funnel={analytics?.funnel.map((stage, index) => ({ ...stage, prev: analytics.previousFunnel[index]?.value ?? 0 })) ?? null} loading={analyticsLoading} error={analyticsError} />
          </SectionCard>
        </Section>

        {/* Section 3 — 渠道对比 */}
        <Section i={3}>
          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                渠道对比
                <InfoTip text="按当前租户的发送、互动、会话与消息记录聚合；没有成本来源的字段明确留空" />
              </span>
            }
          >
            <ChannelCompare channels={analytics?.channels ?? null} loading={analyticsLoading} error={analyticsError} />
          </SectionCard>
        </Section>

        {/* Section 4 — 成交归因流 + 价值点排行（7:5） */}
        <Section i={4} className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <SectionCard
            className="xl:col-span-7"
            title={
              <span className="inline-flex items-center gap-1.5">
                成交归因流
                <InfoTip text="现有数据库没有来源→渠道→价值点→成交金额的可关联记录" />
              </span>
            }
          >
            <AttributionFlow />
          </SectionCard>

          <SectionCard
            className="xl:col-span-5"
            title={
              <span className="inline-flex items-center gap-1.5">
                高转化价值点 Top 5
                <InfoTip text="现有数据库没有结构化价值点出现记录或成交金额来源" />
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
                市场热力
                <InfoTip text="按当前时间窗内的线索所属公司国家，关联触达、回复与询盘记录" />
              </span>
            }
          >
            <MarketHeat markets={analytics?.markets ?? null} loading={analyticsLoading} error={analyticsError} />
          </SectionCard>

          <SectionCard
            className="xl:col-span-7"
            title={
              <span className="inline-flex items-center gap-1.5">
                内容 A/B 测试榜
                <InfoTip text="现有数据库没有实验分流、版本与结果的关联来源" />
              </span>
            }
          >
            <AbTestBoard />
          </SectionCard>
        </Section>

        {/* Section 6 — 数据回流正循环（收官深底大卡） */}
        <Section i={6}>
          <LoopCard loop={analytics?.loop ?? null} loading={analyticsLoading} error={analyticsError} />
        </Section>
      </motion.div>
    </div>
  )
}
