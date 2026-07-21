/**
 * AI 生成内容 Modal（content.md 交互补充）：选产品 → 选渠道 → 选市场/角色 → 生成（shimmer 1.2s → 结果卡）。
 */
import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, RefreshCw, Save, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CHANNEL_MAP, PRODUCTS } from '@/data/mock'
import { ChannelIcon, EvidenceChip } from '@/components/shared'

export type GenerateType = '营销文案' | '海报' | '产品图' | '视频脚本' | '数字人视频'

const MARKETS = ['德国', '美国', '墨西哥', '波兰', '阿联酋', '越南', '巴西'] as const
const ROLES = ['采购负责人', '工程主管', '企业高管'] as const

interface GenerateContentModalProps {
  open: boolean
  type: GenerateType
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

export function GenerateContentModal({ open, type, onOpenChange, onSaved }: GenerateContentModalProps) {
  const [product, setProduct] = useState('gear')
  const [channel, setChannel] = useState('email')
  const [market, setMarket] = useState('德国')
  const [role, setRole] = useState('采购负责人')
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done'>('idle')

  const generate = () => {
    setPhase('loading')
    window.setTimeout(() => setPhase('done'), 1200)
  }

  const close = (o: boolean) => {
    if (!o) setPhase('idle')
    onOpenChange(o)
  }

  const productName = PRODUCTS.find((p) => p.id === product)?.name ?? ''

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles size={17} className="text-amber-500" />
            AI 生成内容 · {type}
          </DialogTitle>
          <DialogDescription>执笔 Agent 基于产品知识档案生成 · 守衡 Agent 同步预检 · 结果可溯源</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* 左：配置 */}
          <div className="space-y-3.5">
            <div>
              <p className="mb-1.5 text-caption text-sand-600">选择产品</p>
              <Select value={product} onValueChange={(v) => { setProduct(v); setPhase('idle') }}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRODUCTS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <p className="mb-1.5 text-caption text-sand-600">投放渠道</p>
              <Select value={channel} onValueChange={(v) => { setChannel(v); setPhase('idle') }}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.values(CHANNEL_MAP).map((c) => (
                    <SelectItem key={c.key} value={c.key}>
                      <span className="flex items-center gap-2">
                        <ChannelIcon channel={c.key} size={13} />
                        {c.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="mb-1.5 text-caption text-sand-600">目标市场</p>
                <Select value={market} onValueChange={(v) => { setMarket(v); setPhase('idle') }}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MARKETS.map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <p className="mb-1.5 text-caption text-sand-600">目标角色</p>
                <Select value={role} onValueChange={(v) => { setRole(v); setPhase('idle') }}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r} value={r}>{r}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button onClick={generate} disabled={phase === 'loading'} className="w-full cursor-pointer bg-pine-800 text-white hover:bg-pine-700">
              {phase === 'loading' ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Sparkles size={14} className="mr-1.5" />}
              {phase === 'loading' ? '执笔 Agent 生成中…' : '生成'}
            </Button>
            <p className="text-caption leading-5 text-sand-500">
              生成内容将进入「待审核」状态，人工授权后才会用于外发。
            </p>
          </div>

          {/* 右：结果卡 */}
          <div className="relative min-h-[260px] overflow-hidden rounded-md border border-sand-200 bg-sand-50/60">
            <AnimatePresence mode="wait">
              {phase === 'idle' && (
                <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                  <Sparkles size={28} className="text-sand-300" />
                  <p className="text-caption text-sand-500">完成左侧配置后点击生成<br />结果将在此预览</p>
                </motion.div>
              )}
              {phase === 'loading' && (
                <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3 p-5">
                  <div className="h-4 w-2/3 rounded bg-sand-100" />
                  <div className="h-3 w-full rounded bg-sand-100" />
                  <div className="h-3 w-11/12 rounded bg-sand-100" />
                  <div className="h-3 w-4/5 rounded bg-sand-100" />
                  <div className="h-16 w-full rounded bg-sand-100" />
                  <div className="pointer-events-none absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/70 to-transparent" />
                </motion.div>
              )}
              {phase === 'done' && (
                <motion.div key="done" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="flex h-full flex-col p-5">
                  <p className="text-body-sm font-semibold text-sand-900">
                    {market}·{role}·{CHANNEL_MAP[channel as keyof typeof CHANNEL_MAP].label} {type}
                  </p>
                  <p className="mt-0.5 text-caption text-sand-500">价值点来源：{productName}</p>
                  <div className="mt-3 space-y-2 rounded-md bg-white p-3.5 text-caption leading-5 text-sand-700 ring-1 ring-sand-200">
                    <p>Sehr geehrte Damen und Herren,</p>
                    <p>als IATF16949-zertifizierter Hersteller liefern wir montagefertige {productName} – ±0,01&nbsp;mm, ohne Nachbearbeitung…</p>
                    <p className="text-sand-500">（完整版本含 3 个语气变体与本地化检查报告）</p>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <EvidenceChip count={3} />
                    <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success">
                      <ShieldCheck size={10} />
                      守衡预检通过
                    </span>
                  </div>
                  <div className="mt-auto flex items-center gap-2 pt-4">
                    <Button size="sm" className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => { close(false); onSaved() }}>
                      <Save size={13} className="mr-1.5" />
                      保存到内容资产
                    </Button>
                    <Button size="sm" variant="outline" className="cursor-pointer" onClick={generate}>
                      <RefreshCw size={13} className="mr-1.5" />
                      重新生成
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
