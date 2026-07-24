import { motion } from 'framer-motion'
import { Bot, Database, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { fmtNum } from '@/data/mock'
import { Button } from '@/components/ui/button'
import {
  buildBuyerUsageSnapshot,
  getBuyerCampaignHandoffs,
  getSavedBuyerLeads,
} from '@/lib/buyer-intelligence'
import { USAGE_BARS } from './data'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** Section 5 — 用量与账单 */
export function BillingSection() {
  const savedBuyerLeads = getSavedBuyerLeads()
  const buyerCampaignDrafts = getBuyerCampaignHandoffs()
  const buyerUsage = buildBuyerUsageSnapshot({
    savedBuyerCount: savedBuyerLeads.length,
    campaignDraftCount: buyerCampaignDrafts.length,
    uniqueSearchCount: new Set([...savedBuyerLeads.map((lead) => lead.searchJobId), ...buyerCampaignDrafts.map((handoff) => handoff.searchJobId)]).size,
    cacheHitCount: Math.max(0, savedBuyerLeads.length + buyerCampaignDrafts.length - new Set(savedBuyerLeads.map((lead) => lead.buyer.id ?? lead.buyer.name)).size),
  })

  return (
    <div className="flex flex-col gap-4">
      {/* 当前计划卡（深底） */}
      <motion.div
        id="billing"
        className="scroll-mt-24 rounded-xl bg-pine-950 p-6 shadow-card"
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-micro-upper text-amber-400">Enterprise</p>
            <h2 className="mt-1 text-h2 text-[#E9F0EA]">企业版</h2>
            <p className="mt-1.5 text-caption text-pine-200">
              合约至 <span className="font-mono">2026-01-31</span> · 专属客户成功经理：Luna
            </p>
            <p className="mt-1 text-caption text-pine-300">
              8 Agent 全量开放 · 无限审核席位 · 7×24 优先支持
            </p>
          </div>
          <button
            type="button"
            onClick={() => toast.success('已通知客户成功经理 Luna', { description: '预计 30 分钟内回复 · 也可直接预约视频会议' })}
            className="cursor-pointer rounded-md border border-amber-500/40 px-3 py-1.5 text-body-sm font-medium text-amber-300 transition-colors duration-fast hover:bg-amber-500/10"
          >
            联系客户经理
          </button>
        </div>
      </motion.div>

      {/* 用量 */}
      <SettingsSection id="billing-usage" title="本月用量" description="账单周期 01-01 至 01-31 · 每月 1 日重置">
        <div className="flex flex-col gap-4">
          {USAGE_BARS.map((bar, i) => {
            const pct = Math.min(100, (bar.used / bar.total) * 100)
            return (
              <div key={bar.label}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-body-sm font-medium text-sand-800">{bar.label}</span>
                  <span className="font-mono text-caption text-sand-600">
                    {fmtNum(bar.used)} / {fmtNum(bar.total)} {bar.unit}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-sand-200">
                  <motion.div
                    className={cn('h-full rounded-full', bar.amber ? 'bg-amber-500' : 'bg-pine-400')}
                    initial={{ width: 0 }}
                    whileInView={{ width: `${pct}%` }}
                    viewport={{ once: true, amount: 0.6 }}
                    transition={{ duration: 0.8, delay: i * 0.1, ease: EASE }}
                  />
                </div>
              </div>
            )
          })}
        </div>

        <div className="mt-5 rounded-md border border-pine-100 bg-pine-50/60 p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white text-pine-700">
              <Database size={15} />
            </span>
            <div>
              <p className="text-body-sm font-semibold text-sand-900">买家情报 demo 用量</p>
              <p className="text-caption text-sand-600">Search → 线索池 → 活动草稿的本地缓存统计</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-4">
            {buyerUsage.cards.map((card) => (
              <div key={card.label} className="rounded-md border border-pine-100 bg-white p-3">
                <p className="text-caption text-sand-500">{card.label}</p>
                <p className="mt-1 font-mono text-h3 text-pine-800">{card.value}</p>
                <p className="mt-0.5 text-caption text-sand-500">{card.note}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 附加服务 */}
        <div className="mt-5 flex items-center gap-3 rounded-md border border-sand-200 bg-sand-50 p-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-pine-100 text-pine-600">
            <Bot size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-sand-900">
              数字人训练额度 <span className="ml-1 font-mono text-caption text-sand-600">2 / 2</span>
            </p>
            <p className="text-caption text-sand-500">已用满 · 增购后可训练新的多语言数字人形象</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success('增购意向已记录', { description: '客户经理 Luna 将携报价与您联系' })}
          >
            <Plus size={14} />
            增购
          </Button>
        </div>
      </SettingsSection>
    </div>
  )
}
