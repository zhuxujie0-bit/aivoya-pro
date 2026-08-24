/**
 * 创建活动向导（campaigns.md §B5）：Modal 880px，4 步——受众 → 内容 → 节奏 → 审核授权。
 * 最后一步突出"等待人工授权"合规话术：守衡 Agent 预检 → 逐批人工授权 → 未授权不外发。
 */
import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check, Database, FileUp, Loader2, RefreshCw, Radar, ShieldCheck, Sparkles, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ChannelIcon, EvidenceChip } from '@/components/shared'
import { CHANNEL_MAP, PRODUCTS, type ChannelKey } from '@/data/mock'
import { createCampaign } from '@/lib/campaigns/client'
import { cn } from '@/lib/utils'
import { RhythmTimeline } from './RhythmTimeline'
import type { RhythmStep } from './data'

/* ============================== 步骤配置 ============================== */

const STEPS = [
  { label: '目标客户', en: 'AUDIENCE' },
  { label: '价值点与内容', en: 'CONTENT' },
  { label: '发送节奏', en: 'RHYTHM' },
  { label: '审核授权', en: 'AUTHORIZE' },
] as const

type Outbound = Exclude<ChannelKey, 'landing'>

const OUTBOUND: readonly Outbound[] = ['email', 'linkedin', 'whatsapp']

const GENERATED: Record<Outbound, { title: string; lines: string[] }> = {
  email: {
    title: '主题：Ihre Feinschneidteile – montagefertig ohne Nachbearbeitung',
    lines: [
      'Sehr geehrte Damen und Herren, als IATF16949-zertifizierter Hersteller liefern wir {公司名} montagefertige {产品线}…',
      '…reduzieren die Montagezeit um bis zu 32 % (Referenz 2024). Gerne sende ich ein kostenloses Musterset.',
    ],
  },
  linkedin: {
    title: '邀请备注（298 / 300 字符）',
    lines: [
      'Hallo, ich habe gesehen, dass {公司名} die Produktion erweitert. Wir fertigen IATF16949-zertifizierte {产品线} – gerne kurz austauschen?',
    ],
  },
  whatsapp: {
    title: '开场消息（含 1 张产品图附件）',
    lines: [
      'Guten Tag, hier ist Zhang Rui von Ningbo Jingcheng (IATF16949). Anbei ein Foto unserer {产品线} – passt ein kurzer Call diese Woche?',
    ],
  },
}

const DEFAULT_RHYTHM: RhythmStep[] = [
  { day: 'D0', waitDays: 0, channel: 'email', label: 'Email 首轮', done: false },
  { day: 'D3', waitDays: 3, channel: 'linkedin', label: 'LinkedIn 连接', done: false },
  { day: 'D7', waitDays: 4, channel: 'whatsapp', label: 'WhatsApp 跟进', done: false },
]

interface CreateCampaignWizardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}

export function CreateCampaignWizard({ open, onOpenChange, onCreated }: CreateCampaignWizardProps) {
  const [step, setStep] = useState(0)
  const [source, setSource] = useState('pool')
  const [channels, setChannels] = useState<Outbound[]>(['email', 'linkedin'])
  const [product, setProduct] = useState('gear')
  const [role, setRole] = useState('采购负责人')
  const [tone, setTone] = useState('正式商务')
  const [generating, setGenerating] = useState(false)
  const [generated, setGenerated] = useState(false)
  const [rhythm, setRhythm] = useState<RhythmStep[]>(DEFAULT_RHYTHM)
  const [dailyCap, setDailyCap] = useState(200)
  const [tzOptimize, setTzOptimize] = useState(true)
  const [authScope, setAuthScope] = useState('batch')
  const [submitting, setSubmitting] = useState(false)

  const audienceCount = 412
  const canNext = step !== 1 || channels.length > 0

  const toggleChannel = (ch: Outbound) => {
    setChannels((prev) => (prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch]))
    setGenerated(false)
  }

  const generate = () => {
    setGenerating(true)
    setGenerated(false)
    window.setTimeout(() => {
      setGenerating(false)
      setGenerated(true)
    }, 1200)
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
  }

  const onAdd = () => {
    setRhythm((prev) => {
      if (prev.length >= 5) return prev
      const next: RhythmStep = { day: 'D0', waitDays: 7, channel: 'email', label: 'Email 随访', done: false }
      return recomputeDays([...prev, next])
    })
  }

  const submit = async () => {
    setSubmitting(true)
    try {
      const productName = PRODUCTS.find((p) => p.id === product)?.name ?? '触达活动'
      const name = `${productName} · ${role}触达`
      // 主渠道取所选渠道的首项，默认 email
      const primaryChannel: Outbound = channels[0] ?? 'email'
      // 由发送节奏节点生成投放步骤；未生成文案时以渠道模板兜底，绝不虚构。
      const steps = rhythm.map((s, i) => {
        const dayOffset = Number(String(s.day).replace(/^D/, '')) || 0
        const content = GENERATED[s.channel as Outbound] ?? GENERATED.email
        return {
          position: i,
          dayOffset,
          subject: s.channel === 'email' ? content.title : '',
          body: content.lines.join('\n\n'),
        }
      })

      // 向导当前 props 未携带受众 leadIds，故以「名称 + 步骤」创建，受众留空——不臆造 lead id。
      const result = await createCampaign({ name, channel: primaryChannel, steps })

      if (!result.ok) {
        toast.error('活动创建失败', {
          description: result.error?.message ?? '请确认活动服务正在运行后重试。',
        })
        setSubmitting(false)
        return
      }

      setSubmitting(false)
      onOpenChange(false)
      onCreated()
      // 复位到首步，便于下次新建
      window.setTimeout(() => setStep(0), 300)
    } catch {
      toast.error('活动创建失败', { description: '无法连接活动服务，请稍后重试。' })
      setSubmitting(false)
    }
  }

  const summaryItems = useMemo(
    () => [
      `受众 ${audienceCount} 家（德国 · 座椅系统 · ${role}）`,
      `渠道 ${channels.map((c) => CHANNEL_MAP[c].label).join(' / ') || '未选择'}`,
      `节奏 ${rhythm.length} 个节点 · 每日上限 ${dailyCap} · 时区优化${tzOptimize ? '开' : '关'}`,
      `产品 ${PRODUCTS.find((p) => p.id === product)?.name ?? '-'} · 语气：${tone}`,
    ],
    [channels, rhythm.length, dailyCap, tzOptimize, product, role, tone, audienceCount],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-lenis-prevent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-[880px]">
        <DialogTitle className="sr-only">新建多渠道触达活动</DialogTitle>

        {/* 步骤条 */}
        <div className="border-b border-sand-200 px-8 pb-5 pt-6">
          <p className="text-h3 text-sand-900">新建多渠道触达活动</p>
          <p className="mt-0.5 text-caption text-sand-500">AI 生成 · 守衡 Agent 预检 · 人工授权后外发</p>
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
                      i < step && 'border-pine-600 bg-pine-600 text-white',
                      i === step && 'border-amber-500 bg-amber-500 text-pine-950',
                      i > step && 'border-sand-300 bg-white text-sand-400',
                    )}
                  >
                    {i < step ? <Check size={13} /> : i + 1}
                  </motion.span>
                  <div className="leading-tight">
                    <p className={cn('text-body-sm font-medium', i <= step ? 'text-sand-900' : 'text-sand-400')}>{s.label}</p>
                    <p className="text-micro uppercase text-sand-400">{s.en}</p>
                  </div>
                </div>
                {i < STEPS.length - 1 && (
                  <div className="mx-4 h-px flex-1 bg-sand-200">
                    <motion.div
                      className="h-full bg-pine-600"
                      initial={false}
                      animate={{ width: i < step ? '100%' : '0%' }}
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
                  <RadioGroup value={source} onValueChange={setSource} className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                    {[
                      { v: 'pool', icon: Database, label: '从线索池筛选', desc: '复用已验证线索 3,296 条' },
                      { v: 'search', icon: Radar, label: '新建搜索', desc: '猎影 Agent 多源发现' },
                      { v: 'import', icon: FileUp, label: '导入名单', desc: 'CSV / Excel 批量导入' },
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

                  <div className="rounded-md border border-sand-200 bg-sand-50/60 p-4">
                    <p className="flex items-center gap-2 text-body-sm font-semibold text-sand-900">
                      <Users size={14} className="text-pine-600" />
                      已选受众预览
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {['德国', '座椅系统制造商', '采购负责人', '验证 3/3 全通过'].map((t) => (
                        <span key={t} className="rounded-full bg-pine-100 px-2.5 py-1 text-caption font-medium text-pine-700">{t}</span>
                      ))}
                      <span className="rounded-full bg-sand-900 px-2.5 py-1 font-mono text-caption font-semibold text-white">共 {audienceCount} 家</span>
                    </div>
                    <p className="mt-3 text-caption text-sand-600">
                      预估触达：首轮 {audienceCount} 家，按每日上限 200 家分 3 天发完；D14 随访按行为条件自动圈选。
                    </p>
                  </div>
                </div>
              )}

              {step === 1 && (
                <div className="space-y-5">
                  <div>
                    <p className="mb-2 text-body-sm font-medium text-sand-900">触达渠道</p>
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
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div>
                      <p className="mb-1.5 text-caption text-sand-600">价值点来源产品</p>
                      <Select value={product} onValueChange={setProduct}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {PRODUCTS.map((p) => (
                            <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <p className="mb-1.5 text-caption text-sand-600">目标角色</p>
                      <Select value={role} onValueChange={setRole}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {['采购负责人', '工程主管', '企业高管'].map((r) => (
                            <SelectItem key={r} value={r}>{r}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <p className="mb-1.5 text-caption text-sand-600">语气风格</p>
                      <Select value={tone} onValueChange={setTone}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {['正式商务', '专业亲和', '简洁直接'].map((t) => (
                            <SelectItem key={t} value={t}>{t}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <Button
                    onClick={generate}
                    disabled={generating || channels.length === 0}
                    className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
                  >
                    {generating ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Sparkles size={14} className="mr-1.5" />}
                    {generating ? '执笔 Agent 生成中…' : '生成渠道原生内容'}
                  </Button>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {channels.map((ch) => (
                      <div key={ch} className="rounded-md border border-sand-200">
                        <div className="flex items-center gap-2 border-b border-sand-200 px-3.5 py-2">
                          <ChannelIcon channel={ch} chip size={12} />
                          <span className="text-body-sm font-medium text-sand-900">{CHANNEL_MAP[ch].label}</span>
                          {generated && (
                            <button
                              type="button"
                              onClick={generate}
                              className="ml-auto flex cursor-pointer items-center gap-1 text-caption text-sand-500 hover:text-pine-700"
                            >
                              <RefreshCw size={11} />
                              重新生成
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
                          ) : generated ? (
                            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
                              <p className="text-body-sm font-medium text-sand-900">{GENERATED[ch].title}</p>
                              {GENERATED[ch].lines.map((l) => (
                                <p key={l} className="mt-1.5 text-caption leading-5 text-sand-600">{l}</p>
                              ))}
                              <div className="mt-2.5 flex items-center gap-2">
                                <EvidenceChip count={3} />
                                <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success">
                                  <ShieldCheck size={10} />
                                  守衡预检通过
                                </span>
                              </div>
                            </motion.div>
                          ) : (
                            <p className="pt-5 text-center text-caption text-sand-400">配置产品 / 角色 / 语气后点击生成</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5">
                  <div className="rounded-md border border-sand-200 p-4">
                    <p className="mb-3 text-body-sm font-medium text-sand-900">触达节点编排（间隔天数可调，节点可增删）</p>
                    <RhythmTimeline steps={rhythm} editable onWaitChange={onWaitChange} onRemove={onRemove} onAdd={onAdd} />
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-md border border-sand-200 px-4 py-3">
                      <label className="text-body-sm font-medium text-sand-900" htmlFor="daily-cap">每日发送上限</label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <input
                          id="daily-cap"
                          type="number"
                          min={50}
                          max={500}
                          value={dailyCap}
                          onChange={(e) => setDailyCap(Math.max(50, Number(e.target.value) || 50))}
                          className="h-9 w-24 cursor-text rounded-md border border-sand-300 bg-white px-3 font-mono text-body-sm text-sand-800 focus:border-pine-600 focus:outline-none focus:ring-2 focus:ring-pine-600/20"
                        />
                        <span className="text-caption text-sand-500">封 / 天（防域名降信誉）</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between rounded-md border border-sand-200 px-4 py-3">
                      <div>
                        <p className="text-body-sm font-medium text-sand-900">时区智能优化</p>
                        <p className="mt-0.5 text-caption text-sand-500">按客户本地时间 09:00-11:00 送达</p>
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
                      等待人工授权 · 合规发送保障
                    </p>
                    <p className="mt-2 text-body-sm leading-6 text-sand-800">
                      本次共 <span className="font-mono font-semibold">{audienceCount}</span> 封首轮内容将由
                      <span className="font-semibold"> 守衡 Agent </span>预检，预检通过后逐批提交人工授权，
                      <span className="font-semibold text-amber-600">未授权内容不会外发</span>。
                      授权记录将写入审计日志，支持随时回滚。
                    </p>
                  </div>

                  <div>
                    <p className="mb-2 text-body-sm font-medium text-sand-900">授权范围</p>
                    <RadioGroup value={authScope} onValueChange={setAuthScope} className="space-y-2">
                      {[
                        { v: 'batch', label: '逐批授权（推荐）', desc: '每个发送批次前均需人工确认，最大管控' },
                        { v: 'template', label: '授权模板后自动', desc: '同模板内容自动外发，变量替换结果仍留档可回滚' },
                      ].map((o) => (
                        <label
                          key={o.v}
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-md border p-3.5 transition-colors duration-fast',
                            authScope === o.v ? 'border-pine-600 bg-pine-50' : 'border-sand-200 hover:border-sand-300',
                          )}
                        >
                          <RadioGroupItem value={o.v} className="mt-0.5" />
                          <div>
                            <p className="text-body-sm font-medium text-sand-900">{o.label}</p>
                            <p className="mt-0.5 text-caption text-sand-500">{o.desc}</p>
                          </div>
                        </label>
                      ))}
                    </RadioGroup>
                  </div>

                  <div className="rounded-md bg-sand-50 px-4 py-3">
                    <p className="mb-1.5 text-caption font-medium text-sand-600">活动摘要</p>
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
            取消
          </Button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="outline" className="cursor-pointer" onClick={() => setStep((s) => s - 1)} disabled={submitting}>
                上一步
              </Button>
            )}
            {step < STEPS.length - 1 ? (
              <Button
                className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
                disabled={!canNext}
                onClick={() => setStep((s) => s + 1)}
              >
                下一步
              </Button>
            ) : (
              <Button
                className="cursor-pointer bg-amber-500 text-pine-950 hover:bg-amber-400"
                onClick={submit}
                disabled={submitting}
              >
                {submitting && <Loader2 size={14} className="mr-1.5 animate-spin" />}
                {submitting ? '提交中…' : '提交预检并创建'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
