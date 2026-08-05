import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Settings2 } from 'lucide-react'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar, type AgentStatus } from '@/components/shared'
import { AGENT_RUNTIME, type AgentRuntime } from './data'
import { cn } from '@/lib/utils'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 当前任务行打字机（agents.md §Section 2：20ms/字符，仅首屏一次） */
function useTypewriter(text: string, speed = 20, delay = 0) {
  const [len, setLen] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t0 = window.setTimeout(() => setLen(text.length), 0)
      return () => window.clearTimeout(t0)
    }
    let iv = 0
    const t0 = window.setTimeout(() => {
      let i = 0
      iv = window.setInterval(() => {
        i += 1
        setLen(i)
        if (i >= text.length) window.clearInterval(iv)
      }, speed)
    }, delay)
    return () => {
      window.clearTimeout(t0)
      if (iv) window.clearInterval(iv)
    }
  }, [text, speed, delay])
  return { display: text.slice(0, len), done: len >= text.length }
}

/** 7 天任务量 sparkline（Agent 色，700ms 描线） */
function AgentSpark({ runtime }: { runtime: AgentRuntime }) {
  const { spark, key } = runtime
  const color = AGENT_MAP[key].color
  const min = Math.min(...spark)
  const max = Math.max(...spark)
  const span = max - min || 1
  const pts = spark.map((v, i) => `${(i / (spark.length - 1)) * 100},${30 - ((v - min) / span) * 24}`)
  return (
    <svg viewBox="0 0 100 34" preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <polygon points={`0,34 ${pts.join(' ')} 100,34`} fill={color} opacity="0.08" />
      <motion.path
        d={`M ${pts.join(' L ')}`}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        initial={{ pathLength: 0 }}
        whileInView={{ pathLength: 1 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.7, ease: 'easeOut' }}
      />
    </svg>
  )
}

interface AgentGridProps {
  onSelect: (agent: AgentKey) => void
  takeover: Record<AgentKey, boolean>
}

/** 八 Agent 状态网格（agents.md §Section 2：4×2，stagger 60ms） */
export function AgentGrid({ onSelect, takeover }: AgentGridProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {AGENT_RUNTIME.map((rt, i) => (
        <AgentCard
          key={rt.key}
          runtime={rt}
          index={i}
          taken={takeover[rt.key]}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

function AgentCard({
  runtime: rt,
  index,
  taken,
  onSelect,
}: {
  runtime: AgentRuntime
  index: number
  taken: boolean
  onSelect: (agent: AgentKey) => void
}) {
  const def = AGENT_MAP[rt.key]
  const status: AgentStatus = taken ? 'review' : rt.key === 'shouheng' ? 'review' : 'running'
  const statusText = taken ? '已接管' : rt.key === 'shouheng' ? '等待审核' : '运行中'
  const { display, done } = useTypewriter(rt.currentTask, 20, 300 + index * 120)
  const [hover, setHover] = useState(false)
  const cardRef = useRef<HTMLDivElement | null>(null)

  return (
    <motion.div
      ref={cardRef}
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.4, delay: index * 0.06, ease: EASE }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => onSelect(rt.key)}
      className={cn(
        'group cursor-pointer rounded-lg border bg-white p-4 shadow-card transition-all duration-fast',
        'hover:-translate-y-0.5 hover:shadow-raised',
        taken ? 'border-amber-400' : 'border-sand-200',
      )}
    >
      {/* 顶行：头像 + 名称 + 状态 */}
      <div className="flex items-start justify-between gap-2">
        <AgentAvatar agent={rt.key} size={32} showName status={status} className="min-w-0" />
        <span
          className={cn(
            'mt-0.5 shrink-0 text-caption',
            status === 'running' && 'text-success',
            status === 'review' && 'text-amber-600',
          )}
        >
          {statusText}
        </span>
      </div>

      {/* 当前任务行（打字机） */}
      <div className="mt-3 flex h-[30px] items-center rounded-md bg-sand-50 px-2">
        <p className="truncate font-mono text-caption text-sand-700">
          {display}
          {!done && <span className="ml-px inline-block h-3 w-[5px] animate-caret-blink bg-sand-400 align-middle" />}
        </p>
      </div>

      {/* 指标行 */}
      <div className="mt-3 grid grid-cols-3 gap-1 text-center">
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-sand-900">{rt.today}</p>
          <p className="mt-0.5 text-caption text-sand-500">今日任务</p>
        </div>
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-sand-900">{rt.successRate}%</p>
          <p className="mt-0.5 text-caption text-sand-500">成功率</p>
        </div>
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-sand-900">{rt.avgDuration}s</p>
          <p className="mt-0.5 text-caption text-sand-500">均耗时</p>
        </div>
      </div>

      {/* 底部 sparkline + hover 配置 */}
      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="min-w-0 flex-1">
          <AgentSpark runtime={rt} />
          <p className="text-[10px] text-sand-400">近 7 天任务量 · {def.duty}</p>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onSelect(rt.key)
          }}
          className={cn(
            'flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-600 transition-all duration-fast hover:bg-sand-100 hover:text-sand-900',
            hover ? 'opacity-100' : 'opacity-0',
          )}
        >
          <Settings2 size={12} />
          配置
        </button>
      </div>
    </motion.div>
  )
}
