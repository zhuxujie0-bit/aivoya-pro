import { motion } from 'framer-motion'
import { ChannelIcon } from '@/components/shared'
import type { ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'

interface AbRow {
  name: string
  channel: ChannelKey
  a: number
  b: number
  status: '已全量' | '进行中 2 天'
}

/** 内容 A/B 测试榜（analytics.md §5 右卡） */
const AB_ROWS: readonly AbRow[] = [
  { name: 'LinkedIn 开场白', channel: 'linkedin', a: 21.4, b: 16.0, status: '已全量' },
  { name: 'Email 主题行-德国', channel: 'email', a: 56.2, b: 48.9, status: '已全量' },
  { name: 'WhatsApp 西语首条', channel: 'whatsapp', a: 24.8, b: 19.6, status: '进行中 2 天' },
  { name: 'Landing Page 主标题', channel: 'landing', a: 12.4, b: 9.8, status: '进行中 2 天' },
]

export function AbTestBoard() {
  const maxLead = Math.max(...AB_ROWS.map((r) => (r.a - r.b) / r.b))
  return (
    <ul className="flex flex-col">
      {AB_ROWS.map((r, i) => {
        const lead = ((r.a - r.b) / r.b) * 100
        const done = r.status === '已全量'
        return (
          <motion.li
            key={r.name}
            initial={{ opacity: 0, y: 10 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.35, delay: i * 0.06, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-center gap-4 border-b border-sand-200 py-3.5 last:border-0"
          >
            {/* 内容名 + 渠道 chip */}
            <div className="flex w-[190px] shrink-0 items-center gap-2">
              <ChannelIcon channel={r.channel} size={13} chip />
              <span className="truncate text-body-sm font-semibold text-sand-900">{r.name}</span>
            </div>
            {/* 版本对比 */}
            <span className="w-[150px] shrink-0 font-mono text-body-sm text-sand-800">
              A <span className="font-medium text-pine-700">{r.a.toFixed(1)}%</span>
              <span className="mx-1 text-sand-400">vs</span>
              B {r.b.toFixed(1)}%
            </span>
            {/* 领先幅度 bar */}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
                <motion.span
                  className={cn('block h-full rounded-full', done ? 'bg-pine-600' : 'bg-amber-500')}
                  initial={{ width: 0 }}
                  whileInView={{ width: `${(lead / (maxLead * 100)) * 100}%` }}
                  viewport={{ once: true, amount: 0.4 }}
                  transition={{ duration: 0.7, delay: 0.1 + i * 0.06, ease: [0.16, 1, 0.3, 1] }}
                />
              </span>
              <span className="shrink-0 font-mono text-caption font-medium text-success">+{lead.toFixed(0)}%</span>
            </div>
            {/* 状态徽章 */}
            <motion.span
              initial={{ scale: 0.8, opacity: 0 }}
              whileInView={{ scale: 1, opacity: 1 }}
              viewport={{ once: true }}
              transition={{ duration: 0.3, delay: 0.2 + i * 0.06, ease: [0.34, 1.56, 0.64, 1] }}
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-caption font-medium',
                done ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning',
              )}
            >
              {r.status}
            </motion.span>
          </motion.li>
        )
      })}
    </ul>
  )
}
