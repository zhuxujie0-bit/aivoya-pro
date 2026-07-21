import { useState } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { Check, Compass, FileEdit, Loader2, MailSearch } from 'lucide-react'
import { toast } from 'sonner'
import { EvidenceChip } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type CardState = 'idle' | 'loading' | 'done'

interface Suggestion {
  id: string
  /** 建议类型 chip */
  type: string
  chipClass: string
  icon: LucideIcon
  title: string
  desc: string
  dataPoint: string
  primary: string
  secondary: string
  /** 次按钮行为：忽略类移出卡片；查看类跳转 */
  secondaryAction: 'dismiss' | 'navigate'
  evidence: number
}

const SUGGESTIONS: readonly Suggestion[] = [
  {
    id: 'market-window',
    type: '市场窗口',
    chipClass: 'bg-amber-100 text-amber-600',
    icon: Compass,
    title: '德国座椅系统制造商 Q1 采购窗口开启',
    desc: '3 家目标客户近期发布供应商寻源信号，建议本周发起触达。',
    dataPoint: '预计新增询盘 +8',
    primary: '采纳并创建活动',
    secondary: '忽略',
    secondaryAction: 'dismiss',
    evidence: 3,
  },
  {
    id: 'content-opt',
    type: '内容优化',
    chipClass: 'bg-pine-100 text-pine-700',
    icon: FileEdit,
    title: 'LinkedIn 开场白 A 版本回复率领先 34%',
    desc: '建议将德国区 LinkedIn 默认模板切换为版本 A。',
    dataPoint: '21.4% vs 16.0%',
    primary: '一键切换',
    secondary: '查看 A/B',
    secondaryAction: 'navigate',
    evidence: 2,
  },
  {
    id: 'lead-enrich',
    type: '线索补全',
    chipClass: 'bg-danger-bg text-danger',
    icon: MailSearch,
    title: '62 条高价值线索缺少决策人邮箱',
    desc: '建议运行一次邮箱补全与验证任务，预计 10 分钟。',
    dataPoint: '预计通过率 78%',
    primary: '立即补全',
    secondary: '稍后',
    secondaryAction: 'dismiss',
    evidence: 2,
  },
]

const TOAST_TEXT: Record<string, string> = {
  'market-window': '已创建活动草稿，待你授权',
  'content-opt': '已切换德国区 LinkedIn 默认模板为版本 A',
  'lead-enrich': '邮箱补全任务已启动，约 10 分钟完成',
}

/**
 * AI 增长建议（dashboard.md §5）：3 张横排卡。
 * 采纳：loading 600ms → success 边框 + toast；忽略：x 24px opacity 0 移出。
 */
export function AiSuggestions() {
  const navigate = useNavigate()
  const [states, setStates] = useState<Record<string, CardState>>({})
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({})

  const adopt = (s: Suggestion) => {
    if (states[s.id] === 'loading' || states[s.id] === 'done') return
    setStates((prev) => ({ ...prev, [s.id]: 'loading' }))
    window.setTimeout(() => {
      setStates((prev) => ({ ...prev, [s.id]: 'done' }))
      toast.success(TOAST_TEXT[s.id], { description: '由 复盘 Agent 生成 · 可溯源' })
    }, 600)
  }

  const onSecondary = (s: Suggestion) => {
    if (s.secondaryAction === 'navigate') {
      navigate('/analytics')
      return
    }
    setDismissed((prev) => ({ ...prev, [s.id]: true }))
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <AnimatePresence initial={false}>
        {SUGGESTIONS.filter((s) => !dismissed[s.id]).map((s, i) => {
          const state = states[s.id] ?? 'idle'
          const Icon = s.icon
          return (
            <motion.div
              key={s.id}
              layout
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              exit={{ opacity: 0, x: 24, transition: { duration: 0.25 } }}
              transition={{ duration: 0.4, delay: i * 0.08, ease: [0.16, 1, 0.3, 1] }}
              className={cn(
                'flex flex-col rounded-lg border bg-white p-5 shadow-card transition-colors duration-base',
                state === 'done' ? 'border-success' : 'border-sand-200',
              )}
            >
              <div className="flex items-center gap-2">
                <motion.span
                  initial={{ scale: 0.9 }}
                  whileInView={{ scale: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.3, ease: [0.34, 1.56, 0.64, 1] }}
                  className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium', s.chipClass)}
                >
                  <Icon size={11} />
                  {s.type}
                </motion.span>
                <EvidenceChip count={s.evidence} />
                {state === 'done' && (
                  <span className="ml-auto inline-flex items-center gap-1 text-caption font-medium text-success">
                    <Check size={12} />
                    已采纳
                  </span>
                )}
              </div>

              <h4 className="mt-3 text-body-sm font-semibold leading-5 text-sand-900">{s.title}</h4>
              <p className="mt-1.5 line-clamp-2 text-caption leading-relaxed text-sand-600">{s.desc}</p>

              <p className="mt-3 font-mono text-caption font-medium text-sand-700">
                <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" />
                {s.dataPoint}
              </p>

              <div className="mt-4 flex items-center gap-2 pt-1">
                <Button
                  size="sm"
                  disabled={state !== 'idle'}
                  onClick={() => adopt(s)}
                  className={cn(
                    'text-white',
                    state === 'done' ? 'bg-success hover:bg-success' : 'bg-pine-800 hover:bg-pine-700',
                  )}
                >
                  {state === 'loading' && <Loader2 size={13} className="animate-spin" />}
                  {state === 'done' ? '已完成' : s.primary}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-sand-600"
                  disabled={state === 'loading'}
                  onClick={() => onSecondary(s)}
                >
                  {s.secondary}
                </Button>
              </div>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
