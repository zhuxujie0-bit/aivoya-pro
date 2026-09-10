import { localErrorMessage } from '@/i18n/local-error'
/**
 * 创建活动向导（campaigns.md §B5）：Modal 880px，4 步——受众 → 内容 → 节奏 → 审核授权。
 * 最后一步突出"等待人工授权"合规话术：守衡 Agent 预检 → 逐批人工授权 → 未授权不外发。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check, Database, FileUp, LayoutTemplate, Loader2, RefreshCw, Radar, ShieldCheck, Sparkles, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { roleLabelsFor, CAMPAIGN_ROLE_KEYS } from '@/lib/audience/buyer-roles'
import { ChannelIcon } from '@/components/shared'
import { CHANNEL_MAP, fmtNum, type ChannelKey } from '@/data/mock'
import { createCampaign, materializeCampaign } from '@/lib/campaigns/client'
import { generateCampaignContent, type CampaignContentChannel } from '@/lib/campaigns/content-client'
import { listProducts, type ProductView } from '@/lib/products/client'
import { cn } from '@/lib/utils'
import { RhythmTimeline } from './RhythmTimeline'
import { hasMissingAudienceCompany, useAudienceLeads, type AudienceLead } from './useAudienceLeads'
import { saveOutreachTemplate, type OutreachTemplate } from '@/lib/campaigns/templates'
import type { RhythmStep } from './data'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

/* ============================== 步骤配置 ============================== */

const STEPS = [
  { labelKey: 'campaigns.stepAudience', en: 'AUDIENCE' },
  { labelKey: 'campaigns.stepContent', en: 'CONTENT' },
  { labelKey: 'campaigns.stepRhythm', en: 'RHYTHM' },
  { labelKey: 'campaigns.stepAuthorize', en: 'AUTHORIZE' },
] as const

type Outbound = Exclude<ChannelKey, 'landing'>

const OUTBOUND: readonly Outbound[] = ['email', 'linkedin', 'whatsapp']

/** 单个渠道的真实生成预览（为首个选中线索生成）。 */
interface ChannelPreview {
  subject?: string
  body: string
  /** 目标语言（后端按线索国家推断） */
  language: string
  /** 该预览生成时所用线索的公司名 */
  company: string
}

const DEFAULT_FOLLOW_UP_GAP_DAYS = 7

const DEFAULT_CHANNELS: Outbound[] = ['email', 'linkedin']

/**
 * 默认节奏必须只覆盖默认勾选的渠道。曾经它固定是 Email→LinkedIn→WhatsApp，而默认渠道
 * 只有前两个：新建出来的活动天生带一个用户从没选过的 WhatsApp 节点，执行器跑不了它，
 * 于是活动详情一直显示「当前发送节奏不可执行」、启动按钮永远灰着。
 */
const DEFAULT_RHYTHM: RhythmStep[] = [
  { day: 'D0', waitDays: 0, channel: 'email', label: originalText('Email 首轮'), done: false },
  { day: 'D3', waitDays: 3, channel: 'linkedin', label: originalText('LinkedIn 连接'), done: false },
]

const DEFAULT_RHYTHM_LABEL_KEYS: TranslationKey[] = [
  'campaigns.rhythmEmailFirst',
  'campaigns.rhythmLinkedinConnect',
]

const BUILTIN_TEMPLATE_IDS = new Set([
  'builtin:auto-parts-triple-email', 'builtin:linkedin-connect', 'builtin:whatsapp-sample',
  'builtin:tier1-committee', 'builtin:expo-activation', 'builtin:distributor-network',
  'builtin:cert-driven', 'builtin:supply-replacement', 'builtin:cost-optimization',
  'builtin:new-market-icebreaker', 'builtin:repurchase-activation', 'builtin:inquiry-fast-response',
])

/* 冷触达的实际收件人是采购与决策层，技术细节等对方回信后再展开；理由见 buyer-roles.ts。 */
const CAMPAIGN_ROLE_LABELS = roleLabelsFor(CAMPAIGN_ROLE_KEYS)

interface CreateCampaignWizardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (campaignId: string) => void
  /** 「模板库」选中的预设：打开向导时带入渠道 + 节奏 + 角色 + 语气。 */
  preset?: OutreachTemplate | null
  /** 线索页「发内容」带入的线索：打开向导时预勾选进受众（不在加载窗口内也会合并显示）。 */
  preselectLeads?: AudienceLead[]
}

export function CreateCampaignWizard({ open, onOpenChange, onCreated, preset, preselectLeads }: CreateCampaignWizardProps) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [step, setStep] = useState(0)
  const [source, setSource] = useState('pool')
  const [channels, setChannels] = useState<Outbound[]>(DEFAULT_CHANNELS)
  const [product, setProduct] = useState('')
  const [productOptions, setProductOptions] = useState<readonly ProductView[]>([])
  const [productsLoading, setProductsLoading] = useState(false)
  const [productsError, setProductsError] = useState(false)
  const [role, setRole] = useState<string>(originalText('采购负责人'))
  const [tone, setTone] = useState<string>(originalText('正式商务'))
  const [generating, setGenerating] = useState(false)
  const [previews, setPreviews] = useState<Partial<Record<Outbound, ChannelPreview>>>({})
  const previewInputVersion = useRef(0)
  const [rhythm, setRhythm] = useState<RhythmStep[]>(DEFAULT_RHYTHM)
  const [rhythmLabelKeys, setRhythmLabelKeys] = useState<(TranslationKey | null)[]>(DEFAULT_RHYTHM_LABEL_KEYS)
  const [dailyCap, setDailyCap] = useState(30)
  const [minDelayMinutes, setMinDelayMinutes] = useState(3)
  const [tzOptimize, setTzOptimize] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const submitInFlight = useRef(false)
  const [templateName, setTemplateName] = useState('')

  // 「模板库」带入预设：打开向导且携带 preset 时，套用其渠道 / 节奏 / 角色 / 语气。
  // 复制对象，避免与内置常量共享引用被后续编辑改动。
  useEffect(() => {
    if (!open || !preset) return
    setChannels(preset.channels.length > 0 ? [...preset.channels] : ['email'])
    setRhythm(preset.rhythm.map((s) => ({ ...s })))
    setRhythmLabelKeys(preset.builtin && BUILTIN_TEMPLATE_IDS.has(preset.id) ? preset.rhythm.map((_, index) => `campaigns.template.${preset.id}.rhythm.${index}`) : preset.rhythm.map(() => null))
    setRole(preset.role)
    setTone(preset.tone)
    previewInputVersion.current += 1
    setPreviews({})
    setStep(0)
  }, [open, preset])

  // 受众：真实线索池
  const { loading: leadsLoading, error: leadsError, leads } = useAudienceLeads(open && source === 'pool')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [countryFilter, setCountryFilter] = useState('all')
  const [companyQuery, setCompanyQuery] = useState('')
  const [verifiedOnly, setVerifiedOnly] = useState(false)

  // 「发内容」带入的线索：打开向导即切到线索池来源并预勾选。
  useEffect(() => {
    if (!open || !preselectLeads?.length) return
    setSource('pool')
    setSelectedIds(new Set(preselectLeads.map((l) => l.id)))
    previewInputVersion.current += 1
    setPreviews({})
    setStep(0)
  }, [open, preselectLeads])

  // 服务端受众列表是 1,500 行的均衡窗口，预选线索可能不在其中——合并到列表最前，
  // 保证它在勾选列表与「已选预览」里可见、可反选。
  const mergedLeads = useMemo(() => {
    if (!preselectLeads?.length) return leads
    const known = new Set(leads.map((l) => l.id))
    const extras = preselectLeads.filter((l) => !known.has(l.id))
    return extras.length > 0 ? [...extras, ...leads] : leads
  }, [leads, preselectLeads])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setProductsLoading(true)
    setProductsError(false)
    void listProducts().then((page) => {
      if (cancelled) return
      setProductOptions(page.items)
      setProductsError(false)
    }).catch(() => {
      if (cancelled) return
      setProductOptions([])
      setProductsError(true)
    }).finally(() => {
      if (!cancelled) setProductsLoading(false)
    })
    return () => { cancelled = true }
  }, [open])

  // 产品来源变化时，把选中项对齐到当前可用选项，避免空选。
  useEffect(() => {
    if (productOptions.length === 0) return
    if (!productOptions.some((p) => p.id === product)) {
      setProduct(productOptions[0].id)
      previewInputVersion.current += 1
      setPreviews({})
    }
  }, [productOptions, product])

  const distinctCountries = useMemo(() => {
    const set = new Set<string>()
    mergedLeads.forEach((l) => {
      if (l.country) set.add(l.country)
    })
    return Array.from(set).sort()
  }, [mergedLeads])

  const verifiedCount = useMemo(() => mergedLeads.filter((l) => l.verified).length, [mergedLeads])

  const filteredLeads = useMemo(() => {
    const q = companyQuery.trim().toLowerCase()
    return mergedLeads.filter((l) => {
      if (verifiedOnly && !l.verified) return false
      if (countryFilter !== 'all' && l.country !== countryFilter) return false
      if (q && !l.company.toLowerCase().includes(q)) return false
      return true
    })
  }, [mergedLeads, countryFilter, companyQuery, verifiedOnly])

  const selectedLeads = useMemo(
    () => mergedLeads.filter((l) => selectedIds.has(l.id)),
    [mergedLeads, selectedIds],
  )
  const audienceCount = selectedIds.size

  const productName = productOptions.find((p) => p.id === product)?.name ?? ''
  const audienceReady = source === 'pool' && selectedLeads.length > 0
  const contentReady = Boolean(productName)
    && channels.length > 0
    && channels.every((channel) => Boolean(previews[channel]?.body.trim()))
  const rhythmReady = rhythm.length > 0
  const stepReady = [audienceReady, contentReady, rhythmReady, audienceReady && contentReady && rhythmReady]
  const canNext = stepReady[step] && !generating && !submitting

  const invalidatePreviews = () => {
    previewInputVersion.current += 1
    setPreviews({})
  }

  const toggleLead = (id: string) => {
    invalidatePreviews()
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllFiltered = () => {
    invalidatePreviews()
    setSelectedIds((prev) => {
      const next = new Set(prev)
      filteredLeads.forEach((l) => next.add(l.id))
      return next
    })
  }

  const clearSelection = () => {
    setSelectedIds(new Set())
    invalidatePreviews()
  }

  const changeSource = (nextSource: string) => {
    setSource(nextSource)
    invalidatePreviews()
  }

  const changeProduct = (nextProduct: string) => {
    setProduct(nextProduct)
    invalidatePreviews()
  }

  const changeRole = (nextRole: string) => {
    setRole(nextRole)
    invalidatePreviews()
  }

  const changeTone = (nextTone: string) => {
    setTone(nextTone)
    invalidatePreviews()
  }

  const toggleChannel = (ch: Outbound) => {
    setChannels((prev) => {
      const next = prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch]
      // 节奏必须跟着渠道走。默认节奏写死 Email→LinkedIn→WhatsApp，所以只勾 Email 的活动
      // 仍然带着两个执行器跑不了的节点，创建出来就是「当前发送节奏不可执行」、启动按钮
      // 永远灰着——用户看不出问题出在一个他从没选过的渠道上。
      syncRhythmToChannels(next)
      return next
    })
    invalidatePreviews()
  }

  /** 删掉未选渠道的节点；一个都不剩时按第一个已选渠道补一个首轮节点。 */
  const syncRhythmToChannels = (selected: readonly Outbound[]) => {
    // rhythm 取自当前渲染的闭包，和 rhythmLabelKeys 下标一一对应，所以两者用同一组
    // 保留下标裁剪，标签不会错位。
    const keptIndexes = rhythm
      .map((step, index) => (selected.includes(step.channel as Outbound) ? index : -1))
      .filter((index) => index >= 0)
    const first = selected[0]
    if (keptIndexes.length > 0) {
      setRhythm(recomputeDays(keptIndexes.map((index) => rhythm[index]!)))
      setRhythmLabelKeys(keptIndexes.map((index) => rhythmLabelKeys[index] ?? null))
      return
    }
    if (!first) {
      setRhythm([])
      setRhythmLabelKeys([])
      return
    }
    setRhythm(recomputeDays([{ day: 'D0', waitDays: 0, channel: first, label: channelStepLabel(first, 0), done: false }]))
    setRhythmLabelKeys([null])
  }

  const generate = async () => {
    if (!audienceReady) {
      toast.error(tRef.current('campaigns.selectAudienceFirst'), {
        description: tRef.current('campaigns.selectAudienceFirstDescription'),
      })
      return
    }
    const requestVersion = previewInputVersion.current + 1
    previewInputVersion.current = requestVersion
    setGenerating(true)
    setPreviews({})

    const productInput = {
      productName,
    }
    // 预览：取首个选中线索为每个渠道各生成 1 条真实文案。
    const lead = selectedLeads[0]
    const leadInput = {
      company: lead.company,
      contactName: lead.contactName || undefined,
      contactTitle: lead.contactTitle || undefined,
      country: lead.country || undefined,
      website: lead.website || undefined,
    }

    try {
      const results = await Promise.all(
        channels.map(async (ch) => {
          const res = await generateCampaignContent({
            product: productInput,
            lead: leadInput,
            channel: ch as CampaignContentChannel,
            role,
            tone,
          })
          return { ch, res }
        }),
      )
      if (requestVersion !== previewInputVersion.current) return

      const nextPreviews: Partial<Record<Outbound, ChannelPreview>> = {}
      const failed: Outbound[] = []
      for (const { ch, res } of results) {
        if (res.ok) {
          nextPreviews[ch] = {
            subject: res.subject,
            body: res.body,
            language: res.language,
            company: lead.company,
          }
        } else {
          failed.push(ch)
        }
      }
      setPreviews(nextPreviews)
      if (failed.length > 0) {
        toast.error(tRef.current('campaigns.partialGenerationFailed'), {
          description: tRef.current('campaigns.channelsGenerationFailed', { channels: failed.map((c) => CHANNEL_MAP[c].label).join(' / ') }),
        })
      }
    } catch {
      // 只有仍是最新一次请求才报错；否则用户改了配置后还会收到上一轮的失败提示。
      if (requestVersion === previewInputVersion.current) {
        toast.error(tRef.current('campaigns.contentGenerationFailed'), { description: tRef.current('campaigns.contentServiceUnavailable') })
      }
    } finally {
      setGenerating(false)
    }
  }

  const recomputeDays = (steps: RhythmStep[]) => {
    let acc = 0
    return steps.map((s, i) => {
      if (i > 0) acc += s.waitDays
      return { ...s, day: `D${acc}` }
    })
  }

  const onWaitChange = (index: number, days: number) => {
    setRhythm((prev) => recomputeDays(prev.map((s, i) => (i === index ? { ...s, waitDays: days } : s))))
  }

  const onRemove = (index: number) => {
    setRhythm((prev) => recomputeDays(prev.filter((_, i) => i !== index)))
    setRhythmLabelKeys((prev) => prev.filter((_, i) => i !== index))
  }

  const onAdd = () => {
    if (rhythm.length >= 5) return
    setRhythm((prev) => {
      /*
        新节点此前是三个字面量：永远 email、永远 7 天、永远叫「Email 随访」。
        于是加出来的节点彼此完全一样，和原有节点又长得不一样（那些叫「首轮」/「跟进」）。
        现在渠道跟着已勾选的渠道走，间隔沿用上一段的实际间隔，标签复用同一个
        channelStepLabel —— 全流程只有「首轮」和「跟进」两套词。
      */
      const channel = channels[prev.length % Math.max(1, channels.length)] ?? channels[0] ?? 'email'
      const previousGap = prev.length > 1 ? prev[prev.length - 1]!.waitDays : DEFAULT_FOLLOW_UP_GAP_DAYS
      const next: RhythmStep = {
        day: 'D0',
        waitDays: previousGap > 0 ? previousGap : DEFAULT_FOLLOW_UP_GAP_DAYS,
        channel,
        label: channelStepLabel(channel, prev.length),
        done: false,
      }
      return recomputeDays([...prev, next])
    })
    setRhythmLabelKeys((prev) => [...prev, 'campaigns.rhythmChannelFollowUp'])
  }

  /** 逐节点换渠道：更新该节点渠道并按位置刷新默认标签（首节点=首轮，其余=跟进）。 */
  const channelStepLabel = (ch: Outbound, index: number) =>
    index === 0 ? `${CHANNEL_MAP[ch].label}${originalText(' 首轮')}` : `${CHANNEL_MAP[ch].label}${originalText(' 跟进')}`

  const onNodeChannelChange = (index: number, ch: Outbound) => {
    setRhythm((prev) => prev.map((s, i) => (i === index ? { ...s, channel: ch, label: channelStepLabel(ch, i) } : s)))
    setRhythmLabelKeys((prev) => prev.map((key, i) => i === index ? (index === 0 ? 'campaigns.rhythmChannelFirst' : 'campaigns.rhythmChannelFollowUp') : key))
  }

  /** 另存为触达模板：以节奏节点渠道为准落库，供「模板库」一键复用。 */
  const saveAsTemplate = () => {
    const name = templateName.trim()
    if (!name) return
    const rhythmChannels = Array.from(
      new Set(rhythm.map((s) => s.channel).filter((c): c is Outbound => c !== 'landing')),
    )
    saveOutreachTemplate({
      name,
      channels: rhythmChannels.length > 0 ? rhythmChannels : channels,
      rhythm: rhythm.map((s) => ({ ...s })),
      role,
      tone,
    })
    setTemplateName('')
    toast.success(tRef.current('cx-campaigns.templateSaved'), { description: tRef.current('cx-campaigns.templateSavedDescription', { name }) })
  }

  const submit = async () => {
    if (submitInFlight.current) return
    if (!audienceReady) {
      toast.error(t('cx-flow.campaignSelectCustomer'), { description: t('cx-flow.campaignSelectCurrentLead') })
      setStep(0)
      return
    }
    if (!contentReady) {
      toast.error(t('cx-flow.campaignRegenerateContent'), { description: t('cx-flow.campaignPreviewExpired') })
      setStep(1)
      return
    }
    if (!rhythmReady) {
      toast.error(t('cx-flow.campaignConfigureRhythm'), { description: t('cx-flow.campaignRhythmRequired') })
      setStep(2)
      return
    }

    submitInFlight.current = true
    setSubmitting(true)
    try {
      const name = `${productName} · ${role}${originalText('触达')}`
      // 主渠道取节奏首节点渠道，回退到所选渠道首项。
      const primaryChannel: Outbound = rhythm[0]?.channel as Outbound ?? channels[0] ?? 'email'

      // 逐节点生成「差异化」真实文案：每个触点按其在节奏中的序号（首轮/跟进/收尾）
      // 生成不同内容——不再让多个节点复用同一份预览。首节点若已有对应渠道的预览则复用，
      // 省一次调用；任一节点生成失败都拒绝创建，避免落下缺失内容的草稿。
      const lead = selectedLeads[0]!
      const productInput = { productName }
      const leadInput = {
        company: lead.company,
        contactName: lead.contactName || undefined,
        contactTitle: lead.contactTitle || undefined,
        country: lead.country || undefined,
        website: lead.website || undefined,
      }
      const generated = await Promise.all(
        rhythm.map(async (s, i) => {
          const channel = s.channel as Outbound
          // 首节点复用 step-2 已生成的对应渠道预览（首轮示例），避免重复调用。
          if (i === 0) {
            const preview = previews[channel]
            if (preview?.body.trim()) return { subject: preview.subject, body: preview.body }
          }
          const result = await generateCampaignContent({
            product: productInput,
            lead: leadInput,
            channel: channel as CampaignContentChannel,
            role,
            tone,
            sequenceIndex: i,
            totalSteps: rhythm.length,
          })
          return result.ok ? { subject: result.subject, body: result.body } : { subject: undefined, body: '' }
        }),
      )
      if (generated.some((content) => !content.body.trim())) {
        setPreviews({})
        setStep(1)
        toast.error(t('cx-flow.campaignIncompleteNodeContent'), {
          description: t('cx-flow.campaignNotCreatedRegenerate'),
        })
        return
      }
      const steps = rhythm.map((rhythmStep, position) => ({
        position,
        dayOffset: Number(String(rhythmStep.day).replace(/^D/, '')),
        channel: rhythmStep.channel as Outbound,
        subject: rhythmStep.channel === 'email' ? generated[position]!.subject ?? '' : '',
        body: generated[position]!.body,
      }))

      const leadIds = selectedLeads.map((selectedLead) => selectedLead.id)
      const result = await createCampaign({ name, channel: primaryChannel, steps, leadIds, dailyLimit: dailyCap, minDelayMinutes, timezone: 'Asia/Shanghai' })

      if (!result.ok) {
        toast.error(tRef.current('campaigns.creationFailed'), {
          description: localErrorMessage(result.error, tRef.current) ?? tRef.current('campaigns.confirmServiceRunning'),
        })
        return
      }

      // main 上这里会统计被静默跳过的节点再事后告警。本分支改成硬拦截——内容没
      // 全部生成就不创建活动（见上方 campaignIncompleteNodeContent 分支），所以
      // 不存在"发出去了但少了几个节点"这种状态，那段告警在这里是死代码。

      // 关键闭环：把首轮内容落为可授权记录（Conversation + pending-approval Message），
      // 使其出现在 AI Agent 中心的「等待人工授权」队列。幂等，失败不阻断活动创建。
      const materialized = await materializeCampaign(result.campaign.id)
      if (!materialized.ok) {
        toast.warning(tRef.current('campaigns.materializationFailed'), {
          description: tRef.current('campaigns.materializationFailedDescription'),
        })
      }

      onOpenChange(false)
      onCreated(result.campaign.id)
      // 复位到首步，便于下次新建
      window.setTimeout(() => setStep(0), 300)
    } catch {
      toast.error(tRef.current('campaigns.creationFailed'), { description: tRef.current('campaigns.serviceUnavailable') })
    } finally {
      setSubmitting(false)
      submitInFlight.current = false
    }
  }

  const summaryItems = useMemo(
    () => [
      t('campaigns.summaryAudience', { count: audienceCount }),
      t('campaigns.summaryChannels', { channels: channels.map((c) => CHANNEL_MAP[c].label).join(' / ') || t('campaigns.notSelected') }),
      t('cx-campaigns.summaryRhythm', { count: rhythm.length }),
      t('campaigns.summaryProduct', { product: productName, tone: tone === originalText('正式商务') ? t('campaigns.toneFormal') : tone === originalText('专业亲和') ? t('campaigns.toneWarm') : tone === originalText('简洁直接') ? t('campaigns.toneConcise') : tone }),
    ],
    [channels, rhythm.length, productName, tone, audienceCount, t],
  )

  const displayRhythm = useMemo(
    () => rhythm.map((item, index) => ({ ...item, label: rhythmLabelKeys[index] ? t(rhythmLabelKeys[index]!, { channel: CHANNEL_MAP[item.channel].label }) : item.label })),
    [rhythm, rhythmLabelKeys, t],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-lenis-prevent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-[880px]">
        <DialogTitle className="sr-only">{t('campaigns.newCampaignFull')}</DialogTitle>

        {/* 步骤条 */}
        <div className="border-b border-sand-200 px-8 pb-5 pt-6">
          <p className="text-h3 text-sand-900">{t('campaigns.newCampaignFull')}</p>
          <p className="mt-0.5 text-caption text-sand-500">{t('campaigns.wizardDescription')}</p>
          <div className="mt-5 flex items-center">
            {STEPS.map((s, i) => (
              <div key={s.en} className={cn('flex items-center', i < STEPS.length - 1 && 'flex-1')}>
                <div className="flex items-center gap-2.5">
                  <motion.span
                    key={`${step}-${i}`}
                    initial={i === step ? { scale: 0.6 } : false}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 18 }}
                    className={cn(
                      'flex h-7 w-7 items-center justify-center rounded-full border font-mono text-caption font-semibold',
                      i < step && stepReady[i] && 'border-pine-600 bg-pine-600 text-white',
                      i === step && 'border-amber-500 bg-amber-500 text-pine-950',
                      (i > step || (i < step && !stepReady[i])) && 'border-sand-300 bg-white text-sand-400',
                    )}
                  >
                    {i < step && stepReady[i] ? <Check size={13} /> : i + 1}
                  </motion.span>
                  <div className="leading-tight">
                    <p className={cn('text-body-sm font-medium', i <= step ? 'text-sand-900' : 'text-sand-400')}>{t(s.labelKey)}</p>
                    <p className="text-micro uppercase text-sand-400">{s.en}</p>
                  </div>
                </div>
                {i < STEPS.length - 1 && (
                  <div className="mx-4 h-px flex-1 bg-sand-200">
                    <motion.div
                      className="h-full bg-pine-600"
                      initial={false}
                      animate={{ width: i < step && stepReady[i] ? '100%' : '0%' }}
                      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 步骤内容 */}
        <div className="min-h-[380px] px-8 py-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            >
              {step === 0 && (
                <div className="space-y-5">
                  <RadioGroup value={source} onValueChange={changeSource} className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                    {[
                      { v: 'pool', icon: Database, label: t('campaigns.filterLeadPool'), desc: t('campaigns.filterLeadPoolDescription') },
                      { v: 'search', icon: Radar, label: t('campaigns.newSearch'), desc: t('campaigns.newSearchDescription') },
                      { v: 'import', icon: FileUp, label: t('campaigns.importList'), desc: t('campaigns.importListDescription') },
                    ].map((o) => (
                      <label
                        key={o.v}
                        className={cn(
                          'flex cursor-pointer items-start gap-3 rounded-md border p-3.5 transition-colors duration-fast',
                          source === o.v ? 'border-pine-600 bg-pine-50' : 'border-sand-200 hover:border-sand-300',
                        )}
                      >
                        <RadioGroupItem value={o.v} className="mt-0.5" />
                        <div>
                          <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
                            <o.icon size={14} className="text-pine-600" />
                            {o.label}
                          </p>
                          <p className="mt-0.5 text-caption text-sand-500">{o.desc}</p>
                        </div>
                      </label>
                    ))}
                  </RadioGroup>

                  {source === 'pool' ? (
                    <div className="space-y-3">
                      {/* 筛选行：国家 + 公司名搜索 + 全选/清空 */}
                      <div className="flex flex-wrap items-center gap-2">
                        <Select value={countryFilter} onValueChange={setCountryFilter}>
                          <SelectTrigger className="h-9 w-40"><SelectValue placeholder={t('campaigns.allCountries')} /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">{t('campaigns.allCountries')}</SelectItem>
                            {distinctCountries.map((c) => (
                              <SelectItem key={c} value={c}>{c}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          value={companyQuery}
                          onChange={(e) => setCompanyQuery(e.target.value)}
                          placeholder={t('campaigns.searchCompany')}
                          className="h-9 w-48"
                        />
                        <button
                          type="button"
                          onClick={() => setVerifiedOnly((v) => !v)}
                          aria-pressed={verifiedOnly}
                          className={cn(
                            'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-caption font-medium transition-colors duration-fast',
                            verifiedOnly
                              ? 'border-pine-600 bg-pine-50 text-pine-700'
                              : 'border-sand-300 bg-white text-sand-600 hover:border-sand-400',
                          )}
                        >
                          <ShieldCheck size={12} />
                          {t('campaigns.verifiedEmailOnly', { count: fmtNum(verifiedCount) })}
                        </button>
                        <div className="ml-auto flex items-center gap-3 text-caption">
                          <button
                            type="button"
                            onClick={selectAllFiltered}
                            className="cursor-pointer font-medium text-pine-700 hover:text-pine-800"
                          >
                            {t('campaigns.selectAllCurrent', { count: filteredLeads.length })}
                          </button>
                          <button
                            type="button"
                            onClick={clearSelection}
                            className="cursor-pointer font-medium text-sand-500 hover:text-sand-700"
                          >
                            {t('campaigns.clear')}
                          </button>
                        </div>
                      </div>

                      {/* 线索列表：可滚动、可勾选 */}
                      <div className="max-h-[240px] overflow-y-auto rounded-md border border-sand-200">
                        {leadsLoading ? (
                          <div className="flex items-center justify-center gap-2 py-10 text-caption text-sand-500">
                            <Loader2 size={14} className="animate-spin" />
                            {t('campaigns.loadingLeadPool')}
                          </div>
                        ) : leadsError ? (
                          <div className="py-10 text-center text-caption text-sand-500">
                            {t('campaigns.leadPoolLoadFailed')}
                          </div>
                        ) : filteredLeads.length === 0 ? (
                          <div className="py-10 text-center text-caption text-sand-500">
                            {t(mergedLeads.length === 0 ? 'campaigns.noLeadsInPool' : 'campaigns.noMatchingLeads')}
                          </div>
                        ) : (
                          <ul className="divide-y divide-sand-100">
                            {filteredLeads.map((l) => {
                              const on = selectedIds.has(l.id)
                              return (
                                <li key={l.id}>
                                  <label
                                    className={cn(
                                      'flex cursor-pointer items-center gap-3 px-3.5 py-2.5 transition-colors duration-fast',
                                      on ? 'bg-pine-50' : 'hover:bg-sand-50',
                                    )}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={on}
                                      onChange={() => toggleLead(l.id)}
                                      className="h-4 w-4 cursor-pointer accent-pine-600"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-body-sm font-medium text-sand-900">{hasMissingAudienceCompany(l) ? t('campaigns.unnamedCompany') : l.company}</p>
                                      <p className="truncate text-caption text-sand-500">
                                        {[l.contactName, l.contactTitle].filter(Boolean).join(' · ') || t('campaigns.contactIncomplete')}
                                      </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {l.country && (
                                        <span className="rounded-full bg-sand-100 px-2 py-0.5 text-micro font-medium text-sand-600">{l.country}</span>
                                      )}
                                      {l.verified ? (
                                        <span className="inline-flex items-center gap-0.5 rounded-full bg-success-bg px-2 py-0.5 text-micro font-medium text-success">
                                          <ShieldCheck size={9} />
                                          {t('campaigns.verified')}
                                        </span>
                                      ) : (
                                        <span className="rounded-full bg-sand-100 px-2 py-0.5 text-micro font-medium text-sand-500">{t('campaigns.pendingVerification')}</span>
                                      )}
                                      {l.priority > 0 && (
                                        <span className="font-mono text-micro text-amber-600">P{l.priority}</span>
                                      )}
                                    </div>
                                  </label>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </div>

                      {/* 已选预览摘要 */}
                      <div className="rounded-md border border-sand-200 bg-sand-50/60 p-4">
                        <p className="flex items-center gap-2 text-body-sm font-semibold text-sand-900">
                          <Users size={14} className="text-pine-600" />
                          {t('campaigns.selectedAudiencePreview')}
                          <span className="ml-auto rounded-full bg-sand-900 px-2.5 py-1 font-mono text-caption font-semibold text-white">{t('campaigns.totalCompanies', { count: audienceCount })}</span>
                        </p>
                        {audienceCount > 0 ? (
                          <p className="mt-3 text-caption text-sand-600">
                            {t('cx-campaigns.estimatedReach', { count: audienceCount })}
                          </p>
                        ) : (
                          <p className="mt-3 text-caption text-sand-500">{t('cx-flow.campaignSelectOneCustomer')}</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-md border border-sand-200 bg-sand-50/60 p-4">
                      <p className="flex items-center gap-2 text-body-sm font-semibold text-sand-900">
                        <Users size={14} className="text-pine-600" />
                        {t(source === 'search' ? 'campaigns.newSearch' : 'campaigns.importList')}
                      </p>
                      <p className="mt-2.5 text-caption text-sand-600">
                        {source === 'search'
                          ? t('campaigns.searchComingSoon')
                          : t('campaigns.importComingSoon')}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {step === 1 && (
                <div className="space-y-5">
                  <div>
                    <p className="mb-2 text-body-sm font-medium text-sand-900">{t('campaigns.outreachChannels')}</p>
                    <div className="flex flex-wrap gap-2">
                      {OUTBOUND.map((ch) => {
                        const on = channels.includes(ch)
                        return (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => toggleChannel(ch)}
                            className={cn(
                              'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-body-sm transition-colors duration-fast',
                              on ? 'border-pine-600 bg-pine-50 text-pine-800' : 'border-sand-200 text-sand-500 hover:border-sand-300',
                            )}
                          >
                            <ChannelIcon channel={ch} size={14} />
                            {CHANNEL_MAP[ch].label}
                            {on && <Check size={13} className="text-pine-600" />}
                          </button>
                        )
                      })}
                    </div>
                    <p className="mt-2 text-caption text-sand-500">
                      {t('cx-campaigns.channelExecutionNotice')}
                    </p>
                  </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      {/* min-w-0：网格列默认按内容撑开，完整产品名会把这一列推宽并压住右邻的「目标角色」。 */}
                      <div className="min-w-0">
                        <p className="mb-1.5 text-caption text-sand-600">{t('campaigns.valueSourceProduct')}</p>
                        <Select value={product} onValueChange={changeProduct} disabled={productsLoading || productsError || productOptions.length === 0}>
                          <SelectTrigger className="w-full"><SelectValue placeholder={t(productsLoading ? 'campaigns.loading' : 'campaigns.selectProduct')} /></SelectTrigger>
                        <SelectContent>
                          {productOptions.map((p) => (
                            <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {productsError && <p role="alert" className="mt-1 text-caption text-danger">{t('campaigns.productProfilesLoadFailed')}</p>}
                      {!productsLoading && !productsError && productOptions.length === 0 && <p className="mt-1 text-caption text-sand-500">{t('campaigns.noProductProfiles')}</p>}
                    </div>
                    <div>
                      <p className="mb-1.5 text-caption text-sand-600">{t('campaigns.targetRole')}</p>
                      <Select value={role} onValueChange={changeRole}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CAMPAIGN_ROLE_LABELS.map((r) => (
                            <SelectItem key={r} value={r}>{r === originalText('采购负责人') ? t('campaigns.roleBuyer') : r === originalText('企业高管') ? t('campaigns.roleExecutive') : r}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <p className="mb-1.5 text-caption text-sand-600">{t('campaigns.toneStyle')}</p>
                      <Select value={tone} onValueChange={changeTone}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {[originalText('正式商务'), originalText('专业亲和'), originalText('简洁直接')].map((toneValue) => (
                            <SelectItem key={toneValue} value={toneValue}>{toneValue === originalText('正式商务') ? t('campaigns.toneFormal') : toneValue === originalText('专业亲和') ? t('campaigns.toneWarm') : t('campaigns.toneConcise')}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      onClick={generate}
                      disabled={generating || !audienceReady || channels.length === 0 || !productName}
                      className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
                    >
                      {generating ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Sparkles size={14} className="mr-1.5" />}
                      {t(generating ? 'campaigns.zhibiGenerating' : 'campaigns.generateNativeContent')}
                    </Button>
                    {selectedLeads.length === 0 ? (
                      <span className="text-caption text-amber-600">{t('campaigns.selectAudienceBeforeGenerating')}</span>
                    ) : (
                      <span className="text-caption text-sand-500">
                        {t('campaigns.previewForLead', { company: hasMissingAudienceCompany(selectedLeads[0]) ? t('campaigns.unnamedCompany') : selectedLeads[0].company })}
                      </span>
                    )}
                  </div>

                  {!generating && !contentReady && (
                    <p role="alert" className="text-caption text-amber-600">{t('cx-flow.campaignGenerateAllChannels')}</p>
                  )}

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {channels.map((ch) => {
                      const preview = previews[ch]
                      return (
                      <div key={ch} className="rounded-md border border-sand-200">
                        <div className="flex items-center gap-2 border-b border-sand-200 px-3.5 py-2">
                          <ChannelIcon channel={ch} chip size={12} />
                          <span className="text-body-sm font-medium text-sand-900">{CHANNEL_MAP[ch].label}</span>
                          {preview && (
                            <button
                              type="button"
                              onClick={generate}
                              className="ml-auto flex cursor-pointer items-center gap-1 text-caption text-sand-500 hover:text-pine-700"
                            >
                              <RefreshCw size={11} />
                              {t('campaigns.regenerate')}
                            </button>
                          )}
                        </div>
                        <div className="relative min-h-[104px] overflow-hidden px-3.5 py-3">
                          {generating ? (
                            <div className="space-y-2">
                              <div className="h-3.5 w-3/4 rounded bg-sand-100" />
                              <div className="h-3 w-full rounded bg-sand-100" />
                              <div className="h-3 w-5/6 rounded bg-sand-100" />
                              <div className="pointer-events-none absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/70 to-transparent" />
                            </div>
                          ) : preview ? (
                            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
                              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 rounded-full bg-pine-100 px-2 py-0.5 text-[11px] font-medium text-pine-700">
                                  {t('campaigns.generatedFor', { company: preview.company, language: preview.language })}
                                </span>
                              </div>
                              {preview.subject && (
                                <p className="text-body-sm font-medium text-sand-900">{t('campaigns.subjectWithValue', { subject: preview.subject })}</p>
                              )}
                              <p className="mt-1.5 whitespace-pre-wrap text-caption leading-5 text-sand-600">{preview.body}</p>
                              <p className="mt-2.5 text-[11px] text-sand-500">{t('campaigns.previewGenerated')}</p>
                            </motion.div>
                          ) : (
                            <p className="pt-5 text-center text-caption text-sand-400">{t('campaigns.configureThenGenerate')}</p>
                          )}
                        </div>
                      </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5">
                  <div className="rounded-md border border-sand-200 p-4">
                    <p className="mb-3 text-body-sm font-medium text-sand-900">{t('campaigns.nodeArrangement')}</p>
                    <RhythmTimeline steps={displayRhythm} editable onWaitChange={onWaitChange} onRemove={onRemove} onAdd={onAdd} onChannelChange={onNodeChannelChange} />
                  </div>
                  <div className="rounded-md border border-sand-200 bg-sand-50/60 px-4 py-3">
                    <p className="text-body-sm font-medium text-sand-900">{t('cx-campaigns.executionLimits')}</p>
                    <p className="mt-1 text-caption text-sand-600">
                      {t('cx-campaigns.executionLimitsDescription')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-md border border-sand-200 px-4 py-3">
                      <label className="text-body-sm font-medium text-sand-900" htmlFor="daily-cap">{t('campaigns.dailySendLimit')}</label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <input
                          id="daily-cap"
                          type="number"
                          min={1}
                          max={10000}
                          value={dailyCap}
                          onChange={(e) => setDailyCap(Math.max(1, Math.min(10000, Math.trunc(Number(e.target.value) || 1))))}
                          className="h-9 w-24 cursor-text rounded-md border border-sand-300 bg-white px-3 font-mono text-body-sm text-sand-800 focus:border-pine-600 focus:outline-none focus:ring-2 focus:ring-pine-600/20"
                        />
                        <span className="text-caption text-sand-500">{t('campaigns.emailsPerDay')}</span>
                      </div>
                    </div>
                    <div className="rounded-md border border-sand-200 px-4 py-3">
                      <label htmlFor="wizard-send-interval" className="text-body-sm font-medium text-sand-900">{t('campaigns.minimumSendInterval')}</label>
                      <select id="wizard-send-interval" value={minDelayMinutes} onChange={event => setMinDelayMinutes(Number(event.target.value))} className="mt-1.5 block h-9 rounded-md border border-sand-300 bg-white px-3">
                        {[1, 3, 5, 6, 10, 15, 30, 60].map(value => <option key={value} value={value}>{t('campaigns.intervalMinutes', { count: value })}</option>)}
                      </select>
                      <p className="mt-2 text-caption text-sand-500">{t('campaigns.pacingMailboxNote', { timezone: 'Asia/Shanghai' })}</p>
                    </div>
                    <div className="flex items-center justify-between rounded-md border border-sand-200 px-4 py-3">
                      <div>
                        <p className="text-body-sm font-medium text-sand-900">{t('campaigns.timezoneOptimization')}</p>
                        <p className="mt-0.5 text-caption text-sand-500">{t('campaigns.timezoneOptimizationDescription')}</p>
                      </div>
                      <Switch checked={tzOptimize} onCheckedChange={setTzOptimize} className="cursor-pointer data-[state=checked]:bg-pine-600" />
                    </div>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-5">
                  <div className="rounded-md border border-amber-500/40 bg-warning-bg px-5 py-4">
                    <p className="flex items-center gap-2 text-body-sm font-semibold text-amber-600">
                      <ShieldCheck size={16} />
                      {t('campaigns.awaitingAuthorizationTitle')}
                    </p>
                    <p className="mt-2 text-body-sm leading-6 text-sand-800">
                      {t('cx-campaigns.reviewQueueIntro', { count: audienceCount })}
                      <span className="font-semibold text-amber-600">{t('campaigns.unauthorizedNotSent')}</span>。
                    </p>
                    <p className="mt-2 text-caption font-medium text-amber-700">{t('cx-campaigns.reviewRequiredNotice')}</p>
                  </div>

                  <div className="rounded-md border border-sand-200 p-4">
                    <p className="mb-1 flex items-center gap-2 text-body-sm font-medium text-sand-900">
                      <LayoutTemplate size={14} className="text-pine-600" />
                      {t('cx-campaigns.saveAsOutreachTemplate')}
                    </p>
                    <p className="mb-3 text-caption text-sand-500">
                      {t('cx-campaigns.saveTemplateDescription')}
                    </p>
                    <div className="flex items-center gap-2">
                      <Input
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        placeholder={t('campaigns.templateNamePlaceholder')}
                        className="h-9 flex-1"
                      />
                      <Button
                        variant="outline"
                        className="cursor-pointer whitespace-nowrap"
                        disabled={!templateName.trim()}
                        onClick={saveAsTemplate}
                      >
                        {t('campaigns.saveTemplate')}
                      </Button>
                    </div>
                  </div>

                  <div className="rounded-md bg-sand-50 px-4 py-3">
                    <p className="mb-1.5 text-caption font-medium text-sand-600">{t('campaigns.campaignSummary')}</p>
                    <ul className="space-y-1">
                      {summaryItems.map((s) => (
                        <li key={s} className="flex items-center gap-2 text-caption text-sand-700">
                          <Check size={11} className="text-pine-600" />
                          {s}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* 底部固定按钮区 */}
        <div className="flex items-center justify-between border-t border-sand-200 bg-sand-50/60 px-8 py-4">
          <Button variant="ghost" className="cursor-pointer" onClick={() => onOpenChange(false)}>
            {t('campaigns.cancel')}
          </Button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="outline" className="cursor-pointer" onClick={() => setStep((s) => s - 1)} disabled={generating || submitting}>
                {t('campaigns.previous')}
              </Button>
            )}
            {step < STEPS.length - 1 ? (
              <Button
                className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
                disabled={!canNext}
                onClick={() => setStep((s) => s + 1)}
              >
                {t('campaigns.next')}
              </Button>
            ) : (
              <Button
                className="cursor-pointer bg-amber-500 text-pine-950 hover:bg-amber-400"
                onClick={submit}
                disabled={submitting || !stepReady[3]}
              >
                {submitting && <Loader2 size={14} className="mr-1.5 animate-spin" />}
                {t(submitting ? 'campaigns.submitting' : 'campaigns.submitPrecheck')}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
