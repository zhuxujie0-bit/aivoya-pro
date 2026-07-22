/**
 * 多渠道触达 · 活动列表（campaigns.md 视图 A）。
 * A0 PageHeader / A1 总览统计条 / A2 活动卡片列表 / B5 创建向导。
 */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Gauge, LayoutTemplate, MailOpen, Plus, Send, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { PageHeader, StatCard } from '@/components/shared'
import { CAMPAIGN_ITEMS } from '@/components/pages/campaigns/data'
import { CampaignCard } from '@/components/pages/campaigns/CampaignCard'
import { CreateCampaignWizard } from '@/components/pages/campaigns/CreateCampaignWizard'

export default function Campaigns() {
  const navigate = useNavigate()
  const [wizardOpen, setWizardOpen] = useState(false)

  const notify = (msg: string) => toast.success(msg)

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Toaster position="top-right" />

      {/* A0 — PageHeader */}
      <PageHeader
        title="多渠道触达"
        description="4 个进行中活动 · 本月触达 1,842 · 综合回复率 18.6%"
        actions={
          <>
            <Button variant="outline" className="cursor-pointer" onClick={() => notify('模板库：12 套行业节奏模板已就绪（演示）')}>
              <LayoutTemplate size={15} className="mr-1.5" />
              模板库
            </Button>
            <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => setWizardOpen(true)}>
              <Plus size={15} className="mr-1.5" />
              新建活动
            </Button>
          </>
        }
      />

      {/* A1 — 总览统计条 */}
      <motion.div
        className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        <StatCard label="进行中活动" value={4} icon={Send} deltaLabel="覆盖 7 国市场" />
        <StatCard label="今日已发送" value={126} icon={Gauge} deltaLabel="配额 200 / 天" />
        <StatCard label="平均打开率" value={54.3} icon={MailOpen} decimals={1} suffix="%" delta={3.2} deltaSuffix="pt" />
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigate('/agents')}
          onKeyDown={(e) => e.key === 'Enter' && navigate('/agents')}
          className="cursor-pointer rounded-lg transition-shadow duration-fast focus:outline-none focus:ring-2 focus:ring-amber-500/40"
          title="前往 AI Agent 中心审核队列"
        >
          <StatCard
            label="待审核内容"
            value={12}
            icon={ShieldCheck}
            deltaLabel="点击前往审核队列 →"
            className="border-amber-500/50 bg-amber-50/40"
          />
        </div>
      </motion.div>

      {/* A2 — 活动卡片列表 */}
      <div className="space-y-4">
        {CAMPAIGN_ITEMS.map((c, i) => (
          <CampaignCard key={c.id} campaign={c} index={i} onToast={notify} />
        ))}
      </div>

      {/* B5 — 创建活动向导 */}
      <CreateCampaignWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onCreated={() => toast.success('活动已创建 · 等待 守衡 Agent 预检（约 2 分钟）', { description: '预检通过后将逐批提交人工授权，未授权内容不会外发。' })}
      />
    </motion.div>
  )
}
