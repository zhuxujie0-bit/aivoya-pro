/**
 * 多渠道触达 · 活动列表（campaigns.md 视图 A）。
 * A0 PageHeader / A1 总览统计条 / A2 活动卡片列表 / B5 创建向导。
 */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Clock3, FileText, Gauge, LayoutTemplate, Linkedin, ListChecks, MailOpen, Plus, Send, ShieldCheck, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { PageHeader, StatCard } from '@/components/shared'
import { CAMPAIGN_ITEMS } from '@/components/pages/campaigns/data'
import { CampaignCard } from '@/components/pages/campaigns/CampaignCard'
import { CreateCampaignWizard } from '@/components/pages/campaigns/CreateCampaignWizard'
import { RESULT_PROFILES } from '@/components/pages/search/data'
import { getBuyerCampaignHandoffs, removeBuyerCampaignHandoff, type BuyerCampaignHandoff } from '@/lib/buyer-intelligence'
import { sendCampaignEmailNow, type EmailRecipientInput } from '@/lib/email/client'

export default function Campaigns() {
  const navigate = useNavigate()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [handoffs, setHandoffs] = useState<BuyerCampaignHandoff[]>(() => getBuyerCampaignHandoffs())

  const notify = (msg: string) => toast.success(msg)
  const launchHandoff = async (handoff: BuyerCampaignHandoff) => {
    const recipient = recipientFromHandoff(handoff)
    if (!recipient) {
      toast.error('首封邮件未发送', {
        description: '该活动草稿缺少可发送邮箱，请先在线索池补全联系人邮箱。',
      })
      return
    }
    const result = await sendCampaignEmailNow({
      campaignId: handoff.id,
      campaignName: handoff.campaignDraft.name,
      subject: handoff.campaignDraft.firstEmail.subject,
      body: handoff.campaignDraft.firstEmail.body,
      recipients: [recipient],
      // Outreach-agent sends fan out across all connected mailboxes so no single
      // address gets overloaded and warming/daily caps are respected.
      rotate: true,
    }, {
      idempotencyKey: `${handoff.id}-${recipient.email}-first-email`,
    })
    if (result.ok && result.summary?.sent) {
      toast.success('首封真实邮件已发送', {
        description: `${recipient.company} · ${recipient.email}`,
      })
    } else {
      toast.error('首封邮件未发送', {
        description: result.error?.message ?? '请先在系统设置中连接可用的企业邮箱。',
      })
    }
  }
  const dismissHandoff = (id: string) => {
    setHandoffs(removeBuyerCampaignHandoff({ handoffId: id }))
    toast.success('已从待启动列表移除')
  }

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

      {handoffs.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="mb-4 rounded-lg border border-pine-200 bg-pine-50/45 p-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-pine-800">
                <Sparkles size={15} />
                买家情报待启动活动
              </p>
              <p className="mt-0.5 text-caption text-sand-600">
                来自客户搜索的买家情报，已带入推荐文案、联系人筛选和证据。
              </p>
            </div>
            <span className="rounded-full bg-white px-2.5 py-1 font-mono text-caption text-pine-700">
              {handoffs.length} 个草稿
            </span>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {handoffs.map((handoff) => (
              <article key={handoff.id} className="rounded-lg border border-sand-200 bg-white p-4 shadow-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-h3 text-sand-900">{handoff.campaignDraft.name}</h3>
                    <p className="mt-1 text-caption text-sand-600">{handoff.campaignDraft.audienceLabel}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-success-bg px-2 py-0.5 text-caption font-semibold text-success">
                    {handoff.score.opportunityScore}
                  </span>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <div className="rounded-md bg-sand-50 p-3">
                    <p className="mb-1 inline-flex items-center gap-1.5 text-caption font-semibold text-sand-700">
                      <FileText size={12} />
                      首封邮件
                    </p>
                    <p className="truncate text-caption text-sand-900">{handoff.campaignDraft.firstEmail.subject}</p>
                    <p className="mt-1 line-clamp-2 text-caption text-sand-500">{handoff.campaignDraft.firstEmail.body}</p>
                  </div>
                  <div className="rounded-md bg-sand-50 p-3">
                    <p className="mb-1 inline-flex items-center gap-1.5 text-caption font-semibold text-sand-700">
                      <Linkedin size={12} />
                      LinkedIn 邀请
                    </p>
                    <p className="line-clamp-3 text-caption text-sand-500">{handoff.campaignDraft.linkedinInvite}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {handoff.buyer.reasons.slice(0, 3).map((reason) => (
                    <span key={reason} className="rounded-full bg-pine-50 px-2 py-0.5 text-caption text-pine-700">{reason}</span>
                  ))}
                </div>
                <div className="mt-3 grid gap-2 border-t border-sand-200 pt-3 text-caption text-sand-600 sm:grid-cols-3">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white">
                    <ListChecks size={12} className="text-pine-700" />
                    证据 {handoff.evidence.length} 条
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white">
                    <Send size={12} className="text-pine-700" />
                    {handoff.campaignDraft.channels.join(' / ')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white">
                    <Clock3 size={12} className="text-pine-700" />
                    {handoff.campaignDraft.followUps.length} 次跟进
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-sand-200 pt-3">
                  <Button size="sm" className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => void launchHandoff(handoff)}>
                    <Send size={14} />
                    发送首封邮件
                  </Button>
                  <Button size="sm" variant="outline" className="cursor-pointer border-sand-300 text-sand-700" onClick={() => setWizardOpen(true)}>
                    <Plus size={14} />
                    打开创建向导
                  </Button>
                  <button
                    type="button"
                    onClick={() => dismissHandoff(handoff.id)}
                    className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
                  >
                    <X size={12} />
                    移除
                  </button>
                </div>
              </article>
            ))}
          </div>
        </motion.section>
      )}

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

function recipientFromHandoff(handoff: BuyerCampaignHandoff): EmailRecipientInput | null {
  const profile = handoff.buyer.id ? RESULT_PROFILES[handoff.buyer.id] : undefined
  const emailContact = profile?.contacts.find((contact) => contact.channel === 'email' && contact.value.includes('@'))
  if (!emailContact) return null
  return {
    leadId: handoff.buyer.id ?? handoff.id,
    email: emailContact.value,
    fullName: emailContact.name,
    company: handoff.buyer.name,
  }
}
