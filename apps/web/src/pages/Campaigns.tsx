/**
 * 多渠道触达 · 活动列表（campaigns.md 视图 A）。
 * A0 PageHeader / A1 总览统计条 / A2 活动卡片列表 / B5 创建向导。
 */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Clock3, FileText, Gauge, LayoutTemplate, Linkedin, ListChecks, Loader2, MailOpen, Plus, Send, ShieldCheck, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { PageHeader, StatCard } from '@/components/shared'
import type { CampaignItem, CampaignCardStatus } from '@/components/pages/campaigns/data'
import { CampaignCard } from '@/components/pages/campaigns/CampaignCard'
import { CreateCampaignWizard } from '@/components/pages/campaigns/CreateCampaignWizard'
import type { AudienceLead } from '@/components/pages/campaigns/useAudienceLeads'
import { RESULT_PROFILES } from '@/components/pages/search/data'
import { getBuyerCampaignHandoffs, removeBuyerCampaignHandoff, type BuyerCampaignHandoff } from '@/lib/buyer-intelligence'
import { sendCampaignEmailNow, type EmailRecipientInput } from '@/lib/email/client'
import { listCampaigns, type CampaignDto } from '@/lib/campaigns/client'
import { getOutreachTemplates, removeOutreachTemplate, type OutreachTemplate } from '@/lib/campaigns/templates'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'

/** 后端活动状态 → 卡片视图状态。draft 视为待审核（review），running 视为进行中（active）。 */
function mapStatus(status: CampaignDto['status']): CampaignCardStatus {
  switch (status) {
    case 'running':
      return 'active'
    case 'paused':
      return 'paused'
    case 'done':
      return 'done'
    case 'draft':
    default:
      return 'review'
  }
}

/** 将后端渠道字符串映射为卡片可识别的渠道键（无法识别时退化为 email）。 */
function mapChannel(channel: string): ChannelKey {
  switch (channel) {
    case 'linkedin':
      return 'linkedin'
    case 'whatsapp':
      return 'whatsapp'
    case 'landing':
      return 'landing'
    default:
      return 'email'
  }
}

/** 将后端 CampaignDto 适配为现有 CampaignCard 所需的 CampaignItem 形状（真实数据驱动）。 */
function toCampaignItem(dto: CampaignDto): CampaignItem {
  const created = new Date(dto.createdAt)
  const createdLabel = Number.isNaN(created.getTime())
    ? ''
    : `${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`
  const cardStatus = mapStatus(dto.status)
  return {
    id: dto.id,
    name: dto.name,
    status: cardStatus,
    statusLabel: dto.statusLabel,
    meta: `受众 ${dto.audienceCount} 家${createdLabel ? ` · 创建于 ${createdLabel}` : ''}`,
    channels: [mapChannel(dto.channel)],
    reached: dto.reached,
    total: dto.audienceCount,
    metrics: {
      open: dto.metrics.openRate ?? undefined,
      reply: dto.metrics.replyRate ?? undefined,
      inquiry: dto.metrics.replied,
      bounce: dto.metrics.bounceRate ?? undefined,
    },
    rhythm: [],
    ...(cardStatus === 'review' ? { reviewCount: dto.audienceCount } : {}),
  }
}

export default function Campaigns() {
  const navigate = useNavigate()
  const location = useLocation()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [templates, setTemplates] = useState<OutreachTemplate[]>([])
  const [preset, setPreset] = useState<OutreachTemplate | null>(null)
  const [preselectLeads, setPreselectLeads] = useState<AudienceLead[]>([])
  const [handoffs, setHandoffs] = useState<BuyerCampaignHandoff[]>(() => getBuyerCampaignHandoffs())
  const [campaigns, setCampaigns] = useState<CampaignDto[]>([])
  const [loading, setLoading] = useState(true)

  // 线索页「发内容」经导航状态带入线索：自动打开向导并预选受众；随后清掉
  // 历史状态，避免后退/刷新重复弹窗。
  useEffect(() => {
    const state = location.state as { openWizard?: boolean; preselectLeads?: AudienceLead[] } | null
    if (!state?.openWizard) return
    setPreselectLeads(Array.isArray(state.preselectLeads) ? state.preselectLeads : [])
    setWizardOpen(true)
    navigate('.', { replace: true, state: null })
  }, [location.state, navigate])

  const loadCampaigns = async (signal?: AbortSignal) => {
    setLoading(true)
    const result = await listCampaigns(signal ? { signal } : {})
    if (signal?.aborted) return
    if (result.ok) {
      setCampaigns(result.campaigns)
    } else {
      setCampaigns([])
      toast.error('活动列表加载失败', {
        description: result.error?.message ?? '无法连接活动服务，请稍后重试。',
      })
    }
    setLoading(false)
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadCampaigns(controller.signal)
    return () => controller.abort()
  }, [])

  const items = campaigns.map(toCampaignItem)
  const activeCount = campaigns.filter((c) => c.status === 'running').length
  const reviewCount = campaigns.filter((c) => c.status === 'draft').length
  // Real aggregates from each campaign's server-computed metrics. Open-rate is intentionally NOT a
  // headline number — open tracking (pixel/webhook) isn't implemented, so a fabricated rate would
  // be dishonest; sent/replied come from real message rows.
  const totalSent = campaigns.reduce((sum, c) => sum + (c.reached ?? 0), 0)
  const totalReplied = campaigns.reduce((sum, c) => sum + (c.metrics?.replied ?? 0), 0)
  const replyRate = totalSent > 0 ? (totalReplied / totalSent) * 100 : 0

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

  // 模板库：内置 12 套 + 用户「另存为授权模板」保存的（localStorage）。打开时刷新，
  // 以便刚在向导保存的模板即时出现。
  const openTemplates = () => {
    setTemplates(getOutreachTemplates())
    setTemplatesOpen(true)
  }
  const useTemplate = (template: OutreachTemplate) => {
    setPreset(template)
    setTemplatesOpen(false)
    setWizardOpen(true)
  }
  const deleteTemplate = (id: string) => {
    removeOutreachTemplate(id)
    setTemplates(getOutreachTemplates())
    toast.success('已删除该模板')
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
        description={`${activeCount} 个进行中活动 · 累计触达 ${totalSent} · 回复率 ${totalSent > 0 ? replyRate.toFixed(1) + '%' : '—'}`}
        actions={
          <>
            <Button variant="outline" className="cursor-pointer" onClick={openTemplates}>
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
        <StatCard label="进行中活动" value={activeCount} icon={Send} deltaLabel={`共 ${campaigns.length} 个活动`} />
        <StatCard label="累计已发送" value={totalSent} icon={Gauge} deltaLabel="真实发送计数" />
        <StatCard label="回复率" value={totalSent > 0 ? replyRate : 0} icon={MailOpen} decimals={1} suffix="%" deltaLabel={totalSent > 0 ? `${totalReplied}/${totalSent} 已回复` : '开信/退信追踪未接入'} />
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
            value={reviewCount}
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
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-sand-200 bg-white p-12 text-body-sm text-sand-500 shadow-card">
          <Loader2 size={16} className="animate-spin" />
          正在加载活动…
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-sand-300 bg-white p-12 text-center shadow-card">
          <Send size={22} className="text-sand-400" />
          <div>
            <p className="text-body-sm font-medium text-sand-800">还没有活动</p>
            <p className="mt-1 text-caption text-sand-500">创建第一个多渠道触达活动，开始向目标买家发信。</p>
          </div>
          <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => setWizardOpen(true)}>
            <Plus size={15} className="mr-1.5" />
            新建活动
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((c, i) => (
            <CampaignCard key={c.id} campaign={c} index={i} onToast={notify} />
          ))}
        </div>
      )}

      {/* B5 — 创建活动向导 */}
      <CreateCampaignWizard
        open={wizardOpen}
        preset={preset}
        preselectLeads={preselectLeads}
        onOpenChange={(open) => {
          setWizardOpen(open)
          if (!open) {
            setPreset(null)
            setPreselectLeads([])
          }
        }}
        onCreated={() => {
          toast.success('活动已创建 · 等待 守衡 Agent 预检（约 2 分钟）', { description: '预检通过后将逐批提交人工授权，未授权内容不会外发。' })
          void loadCampaigns()
        }}
      />

      {/* B6 — 模板库(真实弹窗:12 套行业节奏模板,可选用新建活动) */}
      {templatesOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-pine-950/40 backdrop-blur-sm"
          onClick={() => setTemplatesOpen(false)}
        >
          <div
            className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-sand-200 bg-white p-5 shadow-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-body font-semibold text-sand-900">节奏模板库</h3>
              <button type="button" className="cursor-pointer rounded-md p-1 text-sand-400 hover:bg-sand-100" onClick={() => setTemplatesOpen(false)}>✕</button>
            </div>
            <p className="mb-4 text-caption text-sand-500">内置 12 套行业验证节奏 + 你保存的授权模板，点「使用模板」即以其渠道 / 节奏 / 角色 / 语气新建活动。</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {templates.map((t) => (
                <div key={t.id} className="rounded-lg border border-sand-200 p-3 transition-colors hover:border-pine-400">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-body-sm font-semibold text-sand-900">{t.name}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${t.builtin ? 'bg-pine-50 text-pine-700' : 'bg-amber-50 text-amber-700'}`}>
                      {t.builtin ? '内置' : '我的模板'}
                    </span>
                  </div>
                  {t.description && <p className="mb-2 line-clamp-2 text-caption leading-5 text-sand-600">{t.description}</p>}
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-sand-500">
                    <span>{t.rhythm.length} 步节奏</span>
                    <span>·</span>
                    <span>{t.channels.map((c) => CHANNEL_MAP[c].label).join(' / ')}</span>
                    <span>·</span>
                    <span>{t.role}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 cursor-pointer"
                      onClick={() => useTemplate(t)}
                    >
                      使用模板
                    </Button>
                    {!t.builtin && (
                      <button
                        type="button"
                        onClick={() => deleteTemplate(t.id)}
                        className="shrink-0 cursor-pointer rounded-md border border-sand-200 p-1.5 text-sand-400 transition-colors hover:border-danger/40 hover:text-danger"
                        title="删除模板"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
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
