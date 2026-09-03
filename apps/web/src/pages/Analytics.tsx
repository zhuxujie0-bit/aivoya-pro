import { useState } from 'react'
import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Download } from 'lucide-react'
import { DemoBadge, PageHeader, SectionCard } from '@/components/shared'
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
  const rangeDays = RANGE_DAYS[range] ?? 30

  /** 时间范围切换：驱动 CampaignPerformance 重新拉取 + 按 createdAt 过滤；250ms 为纯视觉过渡。 */
  const onRangeChange = (v: string) => {
    setRange(v)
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
          description="数据截至今天 10:00 · 由 复盘 Agent 归因整理"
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
              <TrendChart />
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
                <InfoTip text="实条为本期，sand 幻影条为上期；条间标注转化率及环比 delta" />
                <DemoBadge />
              </span>
            }
          >
            <CompareFunnel compare={compare} />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                阶段洞察
                <InfoTip text="复盘 Agent 基于漏斗对比自动生成的阶段结论" />
                <DemoBadge />
              </span>
            }
          >
            <StageInsights />
          </SectionCard>
        </Section>

        {/* Section 3 — 渠道对比 */}
        <Section i={3}>
          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                渠道对比
                <InfoTip text="三渠道 × 三指标（打开率 / 回复率 / 询盘率），含首响时长与单询盘成本" />
                <DemoBadge />
              </span>
            }
          >
            <ChannelCompare />
          </SectionCard>
        </Section>

        {/* Section 4 — 成交归因流 + 价值点排行（7:5） */}
        <Section i={4} className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <SectionCard
            className="xl:col-span-7"
            title={
              <span className="inline-flex items-center gap-1.5">
                成交归因流
                <InfoTip text="本月 6 笔成交的三段归因：来源 → 渠道 → 价值点，流带宽度按成交笔数" />
                <DemoBadge />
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
                <InfoTip text="价值点在成交会话中的出现率及关联成交金额（可重叠归因）" />
                <DemoBadge />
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
                <InfoTip text="本月各市场触达 / 回复率 / 询盘，热力条按询盘数填充" />
                <DemoBadge />
              </span>
            }
          >
            <MarketHeat />
          </SectionCard>

          <SectionCard
            className="xl:col-span-7"
            title={
              <span className="inline-flex items-center gap-1.5">
                内容 A/B 测试榜
                <InfoTip text="渠道内容双版本对照实验，领先幅度 = (A-B) ÷ B" />
                <DemoBadge />
              </span>
            }
          >
            <AbTestBoard />
          </SectionCard>
        </Section>

        {/* Section 6 — 数据回流正循环（收官深底大卡） */}
        <Section i={6}>
          <LoopCard />
        </Section>
      </motion.div>
    </div>
  )
}
