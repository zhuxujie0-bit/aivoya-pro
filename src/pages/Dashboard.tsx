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
import { CURRENT_USER, KPI, fmtNum } from '@/data/mock'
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

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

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
  const [range, setRange] = useState('30d')
  const [compare, setCompare] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  /** 时间范围切换：全页 250ms opacity 0.4→1 过渡刷新（数据不变仅演示状态） */
  const onRangeChange = (v: string) => {
    setRange(v)
    setRefreshing(true)
    window.setTimeout(() => setRefreshing(false), 250)
  }

  const exportReport = () => {
    if (exporting) return
    setExporting(true)
    window.setTimeout(() => {
      setExporting(false)
      toast.success('周报已生成并发送至邮箱', { description: 'zhangrui@jingcheng-auto.com' })
    }, 1000)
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
          description={`早安，${CURRENT_USER.name} · 今天 AI Agent 已执行 ${fmtNum(KPI.agent.tasksToday)} 次任务，${KPI.agent.pendingReview} 条内容等待你的授权`}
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
            <KpiCard
              key="discovered"
              label="累计发现客户"
              value={KPI.discovered.value}
              icon={Radar}
              delta={KPI.discovered.delta}
              spark={KPI.discovered.spark}
              tip="多源发现的潜在客户累计总数（覆盖 7 国市场）"
            />,
            <KpiCard
              key="verified"
              label="已验证线索"
              value={KPI.verified.value}
              icon={ShieldCheck}
              delta={KPI.verified.delta}
              spark={KPI.verified.spark}
              subline={`验证通过率 ${KPI.verified.passRate}%`}
              tip="通过电话 / 邮箱 / 反向海关三级可信验证的线索数"
            />,
            <KpiCard
              key="reached"
              label="本月触达"
              value={KPI.reached.value}
              icon={Send}
              delta={KPI.reached.delta}
              spark={KPI.reached.spark}
              subline="Email 1,240 · LinkedIn 386 · WhatsApp 216"
              tip="本月已发起首次触达的客户数（三渠道合计）"
            />,
            <KpiCard
              key="replyRate"
              label="综合回复率"
              value={KPI.replyRate.value}
              icon={Reply}
              delta={KPI.replyRate.delta}
              deltaText="↑ +2.1pt"
              decimals={1}
              suffix="%"
              spark={KPI.replyRate.spark}
              accent
              tip="回复率 = 回复数 ÷ 触达数"
            />,
            <KpiCard
              key="inquiries"
              label="活跃询盘"
              value={KPI.inquiries.value}
              icon={Inbox}
              delta={5}
              deltaText="↑ +5"
              spark={KPI.inquiries.spark}
              subline="本月新增 +23"
              tip="当前处于采购意向沟通中的活跃询盘数"
            />,
            <KpiCard
              key="deals"
              label="本月成交"
              value={KPI.deals.amount / 1000}
              icon={BadgeDollarSign}
              delta={KPI.deals.delta}
              spark={KPI.deals.spark}
              format={(v) => `$${fmtNum(Math.round(v))}K`}
              subline={`${KPI.deals.count} 笔订单`}
              tip={`本月成交金额 · ${KPI.deals.count} 笔订单合计 $486,000`}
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
                增长漏斗 · 本月
                <InfoTip text="口径：发现→验证→触达→打开→回复→询盘→成交，逐级转化率见条间标注" />
              </span>
            }
            actions={
              <label className="flex cursor-pointer items-center gap-2 text-caption text-sand-600">
                较上月
                <Switch checked={compare} onCheckedChange={setCompare} aria-label="较上月对比" />
              </label>
            }
          >
            <GrowthFunnel compare={compare} />
          </SectionCard>

          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                触达渠道构成
                <InfoTip text="本月触达 1,842 的三渠道构成及各渠道回复率" />
              </span>
            }
          >
            <ChannelDonut />
          </SectionCard>
        </Section>

        {/* Section 3 — 世界地图客户分布 + Top 市场 */}
        <Section i={2}>
          <SectionCard
            title={
              <span className="inline-flex items-center gap-1.5">
                世界地图客户分布
                <InfoTip text="累计发现客户的市场分布（合计 12,847），动点大小按客户数" />
              </span>
            }
            description="宁波出发 · 覆盖 7 国目标市场"
          >
            <WorldMapPanel showList showArcs />
          </SectionCard>
        </Section>

        {/* Section 4 — AI Agent 实时动态 + 今日任务概况（8:4） */}
        <Section i={3} className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <SectionCard
            className="xl:col-span-2"
            title={
              <span className="inline-flex items-center gap-2">
                AI Agent 实时动态
                <span className="inline-flex items-center gap-1.5 rounded-full bg-pine-50 px-2 py-0.5">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
                  </span>
                  <span className="text-micro text-danger">LIVE</span>
                </span>
              </span>
            }
            actions={<InfoTip text="8 类 Agent 的任务动态实时流，点击头像查看 Agent 中心" />}
          >
            <AgentLiveFeed />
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
