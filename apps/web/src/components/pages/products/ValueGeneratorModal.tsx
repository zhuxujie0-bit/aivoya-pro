import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Briefcase, Check, RefreshCw, ShoppingCart, Sparkles, Store, Wrench } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { AgentAvatar, EvidenceChip } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import {
  DEALER_PROP, MARKET_OPTIONS, ROLE_OPTIONS, TONE_OPTIONS, VALUE_PROPS,
  type RoleKey, type ValueProp,
} from './data'

const ROLE_ICONS: Record<RoleKey, LucideIcon> = {
  buyer: ShoppingCart,
  engineer: Wrench,
  executive: Briefcase,
  dealer: Store,
}

/** 打字机正文（20ms/字符，prefers-reduced-motion 时直接全量） */
function useTypewriter(text: string, active: boolean, speed = 20) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!active) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t0 = window.setTimeout(() => setN(text.length), 0)
      return () => window.clearTimeout(t0)
    }
    let timer = 0
    const resetTimer = window.setTimeout(() => {
      setN(0)
      timer = window.setInterval(() => {
        setN((v) => {
          if (v >= text.length) {
            window.clearInterval(timer)
            return v
          }
          return v + 1
        })
      }, speed)
    }, 0)
    return () => {
      window.clearTimeout(resetTimer)
      if (timer) window.clearInterval(timer)
    }
  }, [text, active, speed])
  return { display: text.slice(0, n), done: n >= text.length }
}

type Stage = 'config' | 'generating' | 'done'

/* ============================== 结果卡 ============================== */

interface ResultCardProps {
  prop: ValueProp
  index: number
  recommended: boolean
  regenKey: number
  onAdopt: (roleKey: string) => void
  onRegen: (roleKey: string) => void
}

function ResultCard({ prop, index, recommended, regenKey, onAdopt, onRegen }: ResultCardProps) {
  const [adopted, setAdopted] = useState(false)
  const { display, done } = useTypewriter(`${prop.title}：${prop.body}`, true, 20)

  return (
    <motion.li
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.12 * index }}
      className={cn(
        'flex flex-col rounded-lg border bg-white p-4 shadow-card',
        recommended ? 'border-amber-500/60 ring-1 ring-amber-500/30' : 'border-sand-200',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-pine-100 px-2 py-0.5 text-caption font-medium text-pine-700">{prop.roleLabel}</span>
        {recommended && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-600">推荐</span>
        )}
      </div>
      <p className="mt-2.5 min-h-[60px] text-body text-sand-800">
        {display}
        {!done && <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-caret-blink bg-amber-500 align-middle" />}
      </p>
      <div className="mt-2 flex items-center gap-2">
        <EvidenceChip items={prop.evidence} />
        <span className="text-caption text-sand-400">AI 生成 · 可溯源</span>
      </div>
      <div className="mt-3 flex items-center gap-2 border-t border-sand-200 pt-3">
        <Button
          size="sm"
          disabled={adopted}
          onClick={() => {
            setAdopted(true)
            onAdopt(prop.roleKey)
          }}
          className={cn(
            'h-8 cursor-pointer',
            adopted ? 'bg-success text-white hover:bg-success' : 'bg-pine-800 text-white hover:bg-pine-700',
          )}
        >
          {adopted ? (
            <>
              <Check size={13} /> 已采用
            </>
          ) : (
            '采用'
          )}
        </Button>
        <button
          type="button"
          onClick={() => onRegen(prop.roleKey)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
        >
          <RefreshCw size={12} key={regenKey} />
          重新生成
        </button>
      </div>
    </motion.li>
  )
}

/* ============================== Modal ============================== */

interface ValueGeneratorModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  productName: string
}

/** 价值主张生成器（products.md B3：配置 → 生成 → 3 张结果卡） */
export function ValueGeneratorModal({ open, onOpenChange, productName }: ValueGeneratorModalProps) {
  const [stage, setStage] = useState<Stage>('config')
  const [role, setRole] = useState<RoleKey>('buyer')
  const [market, setMarket] = useState<string>('德国')
  const [tone, setTone] = useState<string>('专业严谨')
  const [regens, setRegens] = useState<Record<string, number>>({})

  useEffect(() => {
    if (open) {
      const t0 = window.setTimeout(() => {
        setStage('config')
        setRegens({})
      }, 0)
      return () => window.clearTimeout(t0)
    }
    return undefined
  }, [open])

  const props = useMemo<readonly ValueProp[]>(() => {
    if (role === 'dealer') return [VALUE_PROPS[0], VALUE_PROPS[1], DEALER_PROP]
    return VALUE_PROPS
  }, [role])

  const generate = () => {
    setStage('generating')
    window.setTimeout(() => setStage('done'), 1200)
  }

  const onAdopt = () => {
    toast.success('已加入内容资产', {
      description: `价值主张（${ROLE_OPTIONS.find((r) => r.key === role)?.label} · ${market}）已保存至内容资产`,
    })
  }
  const onRegen = (roleKey: string) => {
    setRegens((prev) => ({ ...prev, [roleKey]: (prev[roleKey] ?? 0) + 1 }))
    toast.info('正在重新生成', { description: '知音 Agent 基于知识档案重新组织叙事' })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-h2 text-sand-900">
            <Sparkles size={18} className="text-amber-500" />
            按角色生成价值主张
          </DialogTitle>
          <p className="text-caption text-sand-500">
            基于《{productName}》知识档案 · 由 知音 · 价值匹配 Agent 生成
          </p>
        </DialogHeader>

        {stage === 'config' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
            {/* 目标客户角色（卡片式单选） */}
            <p className="mb-2 text-body-sm font-semibold text-sand-800">目标客户角色</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {ROLE_OPTIONS.map((r) => {
                const Icon = ROLE_ICONS[r.key]
                const selected = role === r.key
                return (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => setRole(r.key)}
                    className={cn(
                      'flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border px-3 py-3 transition-all duration-fast',
                      selected
                        ? 'border-pine-600 bg-pine-50 text-pine-800 ring-2 ring-pine-600/20'
                        : 'border-sand-200 bg-white text-sand-600 hover:border-sand-300 hover:bg-sand-50',
                    )}
                  >
                    <Icon size={18} className={selected ? 'text-pine-600' : 'text-sand-400'} />
                    <span className="text-body-sm font-medium">{r.label}</span>
                  </button>
                )
              })}
            </div>

            {/* 目标市场 + 语气 */}
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-2 text-body-sm font-semibold text-sand-800">目标市场</p>
                <Select value={market} onValueChange={setMarket}>
                  <SelectTrigger className="w-full border-sand-300">
                    <SelectValue placeholder="选择市场" />
                  </SelectTrigger>
                  <SelectContent>
                    {MARKET_OPTIONS.map((m) => (
                      <SelectItem key={m} value={m} className="cursor-pointer">
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <p className="mb-2 text-body-sm font-semibold text-sand-800">语气</p>
                <div className="flex gap-1.5">
                  {TONE_OPTIONS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTone(t)}
                      className={cn(
                        'flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-body-sm transition-colors duration-fast',
                        tone === t
                          ? 'border-pine-600 bg-pine-50 font-medium text-pine-800'
                          : 'border-sand-200 text-sand-600 hover:bg-sand-100',
                      )}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-sand-200 pt-4">
              <span className="flex items-center gap-2 text-caption text-sand-500">
                <AgentAvatar agent="zhiyin" size={20} />
                生成消耗 3 credits · 结果可人工修订后采用
              </span>
              <Button className="cursor-pointer bg-amber-500 text-pine-950 hover:bg-amber-400" onClick={generate}>
                <Sparkles size={15} />
                生成价值主张
              </Button>
            </div>
          </motion.div>
        )}

        {stage === 'generating' && (
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-lg border border-sand-200 p-4">
                <div className="shimmer h-5 w-16 rounded-full" />
                <div className="shimmer mt-3 h-3.5 w-full rounded" />
                <div className="shimmer mt-2 h-3.5 w-5/6 rounded" />
                <div className="shimmer mt-2 h-3.5 w-4/6 rounded" />
                <div className="shimmer mt-4 h-8 w-full rounded-md" />
              </div>
            ))}
          </div>
        )}

        <AnimatePresence>
          {stage === 'done' && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
              <p className="mb-3 text-caption text-sand-500">
                基于《{productName}》知识档案 · 面向{market}市场 · {tone} · 3 条候选叙事
              </p>
              <ul className="grid gap-3 sm:grid-cols-3">
                {props.map((p, i) => (
                  <ResultCard
                    key={`${p.roleKey}-${regens[p.roleKey] ?? 0}`}
                    prop={p}
                    index={i}
                    recommended={p.roleKey === role}
                    regenKey={regens[p.roleKey] ?? 0}
                    onAdopt={onAdopt}
                    onRegen={onRegen}
                  />
                ))}
              </ul>
              <div className="mt-4 flex justify-end border-t border-sand-200 pt-4">
                <button
                  type="button"
                  onClick={() => setStage('config')}
                  className="cursor-pointer text-body-sm text-sand-500 transition-colors duration-fast hover:text-sand-800"
                >
                  返回调整配置
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  )
}
