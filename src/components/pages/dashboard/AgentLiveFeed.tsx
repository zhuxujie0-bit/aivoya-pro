import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { ACTIVITY_POOL, AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar } from '@/components/shared'
import { cn } from '@/lib/utils'

type FeedBadge = '已通过' | '待审核' | '已回滚'

interface FeedItem {
  key: number
  agent: AgentKey
  time: string
  text: string
  badge?: FeedBadge
}

/** 文案池条目 → 状态徽章（dashboard.md §4：部分条目尾部带徽章） */
const POOL_BADGES: Record<number, FeedBadge> = {
  2: '已通过',
  5: '待审核',
}

function nowTime(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const BADGE_STYLES: Record<FeedBadge, string> = {
  已通过: 'bg-success-bg text-success',
  待审核: 'bg-warning-bg text-warning',
  已回滚: 'bg-sand-100 text-sand-500',
}

/**
 * AI Agent 实时动态流（dashboard.md §4）：ACTIVITY_POOL 循环生成，
 * 新条目每 4s 自顶部插入（x -8→0, opacity 0→1），底缘遮罩渐隐。
 */
export function AgentLiveFeed() {
  const navigate = useNavigate()
  const counter = useRef(100)
  const poolIdx = useRef(5)
  const [items, setItems] = useState<FeedItem[]>(() => [
    ...ACTIVITY_POOL.slice(0, 5).map((a) => ({
      key: a.id,
      agent: a.agent,
      time: a.time,
      text: a.text,
      badge: POOL_BADGES[a.id],
    })),
    {
      key: 99,
      agent: 'feishu' as AgentKey,
      time: '10:31:56',
      text: '触达执行 Agent 已将 3 封超频邮件回滚至人工版本',
      badge: '已回滚' as FeedBadge,
    },
  ])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const poolItem = ACTIVITY_POOL[poolIdx.current % ACTIVITY_POOL.length]
      poolIdx.current += 1
      counter.current += 1
      setItems((prev) =>
        [
          {
            key: counter.current,
            agent: poolItem.agent,
            time: nowTime(),
            text: poolItem.text,
            badge: POOL_BADGES[poolItem.id],
          },
          ...prev,
        ].slice(0, 12),
      )
    }, 4000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="relative">
      <ul className="flex h-[320px] flex-col gap-0.5 overflow-hidden pr-1">
        {items.map((item, i) => {
          const def = AGENT_MAP[item.agent]
          return (
            <motion.li
              key={item.key}
              layout="position"
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{
                duration: 0.3,
                delay: i < 6 && item.key <= 99 ? i * 0.12 : 0,
                ease: [0.16, 1, 0.3, 1],
              }}
              className="group flex items-start gap-2.5 rounded-md px-2 py-2 transition-colors duration-fast hover:bg-sand-100"
            >
              <button
                type="button"
                onClick={() => navigate('/agents')}
                className="mt-0.5 shrink-0 cursor-pointer"
                aria-label={`查看 ${def.name} Agent`}
              >
                <AgentAvatar agent={item.agent} size={24} status="running" />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-body-sm font-semibold text-sand-900">
                    {def.codename} · {def.name}
                  </span>
                  <span className="shrink-0 font-mono text-caption text-sand-500">{item.time}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-body-sm text-sand-700" title={item.text}>
                    {item.text}
                  </p>
                  {item.badge && (
                    <button
                      type="button"
                      onClick={item.badge === '待审核' ? () => navigate('/agents') : undefined}
                      className={cn(
                        'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-3',
                        BADGE_STYLES[item.badge],
                        item.badge === '待审核' && 'cursor-pointer hover:brightness-95',
                      )}
                    >
                      {item.badge}
                    </button>
                  )}
                </div>
              </div>
            </motion.li>
          )
        })}
      </ul>
      {/* 底缘遮罩渐隐 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-white to-transparent" />
    </div>
  )
}
