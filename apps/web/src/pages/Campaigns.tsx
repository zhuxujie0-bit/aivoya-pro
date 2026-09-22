import { localErrorMessage } from '@/i18n/local-error'
/**
 * 多渠道触达 · 活动列表（campaigns.md 视图 A）。
 * A0 PageHeader / A1 总览统计条 / A2 活动卡片列表 / B5 创建向导。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Clock3, FileText, Gauge, LayoutTemplate, Linkedin, ListChecks, MailOpen, Plus, Send, ShieldCheck, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { PageHeader, SectionCard, StatCard } from '@/components/shared'
import { TrendChart } from '@/components/pages/analytics/TrendChart'
import { getAnalytics } from '@/lib/analytics/client'
import type { AnalyticsDto } from '@/server/analytics-api'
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
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

const BUILTIN_TEMPLATE_IDS = new Set([
  'builtin:auto-parts-triple-email', 'builtin:linkedin-connect', 'builtin:whatsapp-sample',
  'builtin:tier1-committee', 'builtin:expo-activation', 'builtin:distributor-network',
  'builtin:cert-driven', 'builtin:supply-replacement', 'builtin:cost-optimization',
  'builtin:new-market-icebreaker', 'builtin:repurchase-activation', 'builtin:inquiry-fast-response',
])

function builtinTemplateText(
  template: OutreachTemplate,
  field: 'name' | 'description',
  t: (key: TranslationKey) => string,
): string {
  if (!template.builtin || !BUILTIN_TEMPLATE_IDS.has(template.id)) return template[field] ?? ''
  return t(`campaigns.template.${template.id}.${field}`)
}

function builtinRoleText(template: OutreachTemplate, t: (key: TranslationKey) => string): string {
  if (!template.builtin) return template.role
  if (template.role === originalText('采购负责人')) return t('campaigns.roleBuyer')
  if (template.role === originalText('企业高管')) return t('campaigns.roleExecutive')
  return template.role
}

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
function toCampaignItem(dto: CampaignDto, t: (key: TranslationKey, vars?: Record<string, string | number>) => string): CampaignItem {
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
    meta: createdLabel
      ? t('campaigns.cardMetaWithDate', { count: dto.audienceCount, date: createdLabel })
      : t('campaigns.cardMeta', { count: dto.audienceCount }),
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
    ...(cardStatus === 'review' ? { reviewCount: dto.pendingReviewCount ?? 0 } : {}),
  }
}

export default function Campaigns() {
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  // 线索页「发内容」经导航状态带入线索：自动打开向导并预选受众。这个页面每次从
  // 线索页跳转过来都是全新挂载（不是同一实例复用），所以在挂载期间读一次
  // location.state 作为初始值就够了，不需要 effect 里再 setState 响应它。
  const initialNav = location.state as { openWizard?: boolean; preselectLeads?: AudienceLead[] } | null
  const [wizardOpen, setWizardOpen] = useState(() => Boolean(initialNav?.openWizard))
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [templates, setTemplates] = useState<OutreachTemplate[]>([])
  const [preset, setPreset] = useState<OutreachTemplate | null>(null)
  const [preselectLeads, setPreselectLeads] = useState<AudienceLead[]>(
    () => (initialNav?.openWizard && Array.isArray(initialNav.preselectLeads) ? initialNav.preselectLeads : []),
  )
  const [handoffs, setHandoffs] = useState<BuyerCampaignHandoff[]>(() => getBuyerCampaignHandoffs())
  const [campaigns, setCampaigns] = useState<CampaignDto[]>([])
  const [loading, setLoading] = useState(true)
  // 增长趋势图（复用效果分析的 30 天趋势数据）
  const [analytics, setAnalytics] = useState<AnalyticsDto | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(true)
  const [analyticsError, setAnalyticsError] = useState<string | null>(null)

  // 只负责清掉导航状态，避免后退/刷新重复弹窗；打开向导/预选受众已在初始化时读完。
  useEffect(() => {
    const state = location.state as { openWizard?: boolean; preselectLeads?: AudienceLead[] } | null
    if (state?.openWizard) navigate('.', { replace: true, state: null })
  }, [location.state, navigate])

  // 拉取活动列表：直接写在 effect 里（不再经一个独立的 loadCampaigns 回调转call），
  // 因为 react-hooks 编译器规则无法确认「effect 调用一个外部函数、该函数里有
  // setState」在 await 之后才执行是安全的，会连带报「effect 内同步 setState」。
  useEffect(() => {
    const controller = new AbortController()
    void listCampaigns({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) {
        setCampaigns(result.campaigns)
      } else {
        setCampaigns([])
        toast.error(tRef.current('campaigns.listLoadFailed'), {
          description: localErrorMessage(result.error, tRef.current) ?? tRef.current('campaigns.serviceUnavailable'),
        })
      }
      setLoading(false)
    })
    return () => controller.abort()
  }, [])

  // 拉取近 30 天增长趋势，用于统计条下方的趋势图。
  useEffect(() => {
    const controller = new AbortController()
    void getAnalytics('30d', { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) setAnalytics(result.analytics)
      else setAnalyticsError(result.localFallback ? tRef.current('analytics.unavailableRetry') : result.message)
      setAnalyticsLoading(false)
    }).catch((error) => {
      if (controller.signal.aborted) return
      setAnalyticsError(error instanceof Error ? error.message : tRef.current('analytics.unavailableRetry'))
      setAnalyticsLoading(false)
    })
    return () => controller.abort()
  }, [])

  const items = campaigns.map((campaign) => toCampaignItem(campaign, t))
  const activeCount = campaigns.filter((c) => c.status === 'running').length
  const reviewCount = campaigns.reduce((total, campaign) => total + (campaign.pendingReviewCount ?? 0), 0)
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
      toast.error(tRef.current('campaigns.firstEmailNotSent'), {
        description: tRef.current('campaigns.missingRecipientEmail'),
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
    if (result.ok && result.summary?.queued) {
      toast.success(tRef.current('campaigns.emailQueued'), { description: tRef.current('campaigns.emailQueuedDescription') })
    } else if (result.ok && result.summary?.sent) {
      toast.success(tRef.current('campaigns.firstEmailSent'), {
        description: `${recipient.company} · ${recipient.email}`,
      })
    } else {
      toast.error(tRef.current('campaigns.firstEmailNotSent'), {
        description: localErrorMessage(result.error, tRef.current) ?? tRef.current('campaigns.connectMailbox'),
      })
    }
  }
  const dismissHandoff = (id: string) => {
    setHandoffs(removeBuyerCampaignHandoff({ handoffId: id }))
    toast.success(t('campaigns.removedFromLaunchList'))
  }

  // 模板库：内置 12 套 + 用户保存的触达节奏模板（localStorage）。打开时刷新，
  // 以便刚在向导保存的模板即时出现。
  const openTemplates = () => {
    setTemplates(getOutreachTemplates())
    setTemplatesOpen(true)
  }
  const applyTemplate = (template: OutreachTemplate) => {
    setPreset(template)
    setTemplatesOpen(false)
    setWizardOpen(true)
  }
  const deleteTemplate = (id: string) => {
    removeOutreachTemplate(id)
    setTemplates(getOutreachTemplates())
    toast.success(t('campaigns.templateDeleted'))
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
        title={t('campaigns.title')}
        description={t('campaigns.headerDescription', { active: activeCount, sent: totalSent, rate: totalSent > 0 ? replyRate.toFixed(1) + '%' : '—' })}
        actions={
          <>
            <Button variant="outline" className="cursor-pointer" onClick={openTemplates}>
              <LayoutTemplate size={15} className="mr-1.5" />
              {t('campaigns.templateLibrary')}
            </Button>
            <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => setWizardOpen(true)}>
              <Plus size={15} className="mr-1.5" />
              {t('campaigns.newCampaign')}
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
        <StatCard label={t('campaigns.activeCampaigns')} value={activeCount} icon={Send} deltaLabel={t(campaigns.length === 1 ? 'campaigns.totalOneCampaign' : 'campaigns.totalCampaigns', { count: campaigns.length })} />
        <StatCard label={t('campaigns.totalSent')} value={totalSent} icon={Gauge} deltaLabel={t('campaigns.realSendCount')} />
        {/* 一封没发算不出回复率。页头副标题一直显示「—」，这张卡却显示 0%，
            同一页两个口径；0 分母的比例是未知，不是零。 */}
        <StatCard label={t('campaigns.replyRate')} value={replyRate} unavailable={totalSent === 0} icon={MailOpen} decimals={1} suffix="%" deltaLabel={totalSent > 0 ? t('campaigns.repliedFraction', { replied: totalReplied, sent: totalSent }) : t('campaigns.trackingUnavailable')} />
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigate('/agents')}
          onKeyDown={(e) => e.key === 'Enter' && navigate('/agents')}
          className="cursor-pointer rounded-lg transition-shadow duration-fast focus:outline-none focus:ring-2 focus:ring-amber-500/40"
          title={t('campaigns.goToAgentReviewQueue')}
        >
          <StatCard
            label={t('campaigns.contentAwaitingReview')}
            value={reviewCount}
            icon={ShieldCheck}
            deltaLabel={t('campaigns.clickToReviewQueue')}
            className="border-amber-500/50 bg-amber-50/40"
          />
        </div>
      </motion.div>

      {/* A1.5 — 增长趋势图（复用效果分析趋势，置于统计条下方） */}
      <motion.div
        className="mb-4"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        <SectionCard noPadding>
          <div className="p-6">
            <TrendChart
              points={analytics?.trend ?? null}
              replyRate={analytics?.loop.replyRate ?? null}
              previousReplyRate={analytics?.loop.previousReplyRate ?? null}
              rangeDays={30}
              loading={analyticsLoading}
              error={analyticsError}
            />
          </div>
        </SectionCard>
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
                {t('campaigns.buyerIntelDrafts')}
              </p>
              <p className="mt-0.5 text-caption text-sand-600">
                {t('campaigns.buyerIntelDraftsDescription')}
              </p>
            </div>
            <span className="rounded-full bg-white px-2.5 py-1 font-mono text-caption text-pine-700">
              {t(handoffs.length === 1 ? 'campaigns.oneDraft' : 'campaigns.drafts', { count: handoffs.length })}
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
                      {t('campaigns.firstEmail')}
                    </p>
                    <p className="truncate text-caption text-sand-900">{handoff.campaignDraft.firstEmail.subject}</p>
                    <p className="mt-1 line-clamp-2 text-caption text-sand-500">{handoff.campaignDraft.firstEmail.body}</p>
                  </div>
                  <div className="rounded-md bg-sand-50 p-3">
                    <p className="mb-1 inline-flex items-center gap-1.5 text-caption font-semibold text-sand-700">
                      <Linkedin size={12} />
                      {t('campaigns.linkedinInvite')}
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
                    {t('campaigns.evidenceCount', { count: handoff.evidence.length })}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white">
                    <Send size={12} className="text-pine-700" />
                    {handoff.campaignDraft.channels.join(' / ')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white">
                    <Clock3 size={12} className="text-pine-700" />
                    {t('campaigns.followUpCount', { count: handoff.campaignDraft.followUps.length })}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-sand-200 pt-3">
                  <Button size="sm" className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => void launchHandoff(handoff)}>
                    <Send size={14} />
                    {t('campaigns.sendFirstEmail')}
                  </Button>
                  <Button size="sm" variant="outline" className="cursor-pointer border-sand-300 text-sand-700" onClick={() => setWizardOpen(true)}>
                    <Plus size={14} />
                    {t('campaigns.openWizard')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => dismissHandoff(handoff.id)}
                    className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
                  >
                    <X size={12} />
                    {t('campaigns.remove')}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </motion.section>
      )}

      {/* A2 — 活动卡片列表 */}
      {loading ? (
        /* 骨架而非转圈：转圈只说明"有事在发生"，给不出时长与结构预期，而这一屏的真实内容是
           若干张开发任务卡。用与卡片等高的占位块，内容到达时不会把下方顶走。
           见 Products.tsx 同一处改动的说明。 */
        <div className="space-y-3" aria-label={t('campaigns.loadingCampaigns')} aria-busy="true">
          {Array.from({ length: 2 }, (_, index) => (
            <div key={index} className="h-[180px] animate-pulse rounded-lg border border-sand-200 bg-sand-100" aria-hidden />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-sand-300 bg-white p-12 text-center shadow-card">
          <Send size={22} className="text-sand-400" />
          <div>
            <p className="text-body-sm font-medium text-sand-800">{t('campaigns.noCampaigns')}</p>
            <p className="mt-1 text-caption text-sand-500">{t('campaigns.noCampaignsDescription')}</p>
          </div>
          <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => setWizardOpen(true)}>
            <Plus size={15} className="mr-1.5" />
            {t('campaigns.newCampaign')}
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
        onCreated={(campaignId) => {
          toast.success(t('cx-campaigns.createdReviewThenStart'), { description: t('cx-campaigns.approvalDoesNotSend') })
          navigate(`/campaigns/${campaignId}`)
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
              <h3 className="text-body font-semibold text-sand-900">{t('campaigns.rhythmTemplateLibrary')}</h3>
              <button type="button" className="cursor-pointer rounded-md p-1 text-sand-400 hover:bg-sand-100" onClick={() => setTemplatesOpen(false)}>✕</button>
            </div>
            <p className="mb-4 text-caption text-sand-500">{t('cx-campaigns.templateLibraryDescription')}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {templates.map((template) => (
                <div key={template.id} className="rounded-lg border border-sand-200 p-3 transition-colors hover:border-pine-400">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-body-sm font-semibold text-sand-900">{builtinTemplateText(template, 'name', t)}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${template.builtin ? 'bg-pine-50 text-pine-700' : 'bg-amber-50 text-amber-700'}`}>
                      {template.builtin ? t('campaigns.builtin') : t('campaigns.myTemplate')}
                    </span>
                  </div>
                  {template.description && <p className="mb-2 line-clamp-2 text-caption leading-5 text-sand-600">{builtinTemplateText(template, 'description', t)}</p>}
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-sand-500">
                    <span>{t(template.rhythm.length === 1 ? 'campaigns.oneStepRhythm' : 'campaigns.stepRhythmCount', { count: template.rhythm.length })}</span>
                    <span>·</span>
                    <span>{template.channels.map((c) => CHANNEL_MAP[c].label).join(' / ')}</span>
                    <span>·</span>
                    <span>{builtinRoleText(template, t)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 cursor-pointer"
                      onClick={() => applyTemplate(template)}
                    >
                      {t('campaigns.useTemplate')}
                    </Button>
                    {!template.builtin && (
                      <button
                        type="button"
                        onClick={() => deleteTemplate(template.id)}
                        className="shrink-0 cursor-pointer rounded-md border border-sand-200 p-1.5 text-sand-400 transition-colors hover:border-danger/40 hover:text-danger"
                        title={t('campaigns.deleteTemplate')}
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
