import { motion } from 'framer-motion'
import { EvidenceChip } from '@/components/shared'

interface ValuePoint {
  rank: number
  name: string
  /** 出现在成交会话的比例 */
  rate: number
  /** 关联成交金额 */
  amount: string
}

/** 高转化价值点 Top 5（analytics.md §4 右卡） */
const VALUE_POINTS: readonly ValuePoint[] = [
  { rank: 1, name: 'IATF16949 体系认证', rate: 68, amount: '$302K' },
  { rank: 2, name: '免二次机加工（IT7-IT8）', rate: 54, amount: '$214K' },
  { rank: 3, name: '48 小时快速打样', rate: 41, amount: '$96K' },
  { rank: 4, name: '材料利用率 -18% 成本', rate: 33, amount: '$88K' },
  { rank: 5, name: '月产能 800 万件', rate: 28, amount: '$61K' },
]

/** 价值点排行（名次 Sora amber-600 + 出现率 bar 0→值 700ms stagger 70ms + 关联成交） */
export function ValuePointRank() {
  const maxRate = Math.max(...VALUE_POINTS.map((v) => v.rate))
  return (
    <div>
      <ul className="flex flex-col">
        {VALUE_POINTS.map((v, i) => (
          <motion.li
            key={v.rank}
            initial={{ opacity: 0, y: 10 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.35, delay: i * 0.07, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-center gap-3 border-b border-sand-200 py-3 last:border-0"
          >
            <span className="w-6 shrink-0 font-display text-data-md text-amber-600">{v.rank}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-body-sm font-semibold text-sand-900">{v.name}</p>
                <span className="shrink-0 font-mono text-body-sm font-medium text-sand-900">{v.amount}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
                  <motion.span
                    className="block h-full rounded-full bg-pine-600"
                    initial={{ width: 0 }}
                    whileInView={{ width: `${(v.rate / maxRate) * 100}%` }}
                    viewport={{ once: true, amount: 0.4 }}
                    transition={{ duration: 0.7, delay: i * 0.07, ease: [0.16, 1, 0.3, 1] }}
                  />
                </span>
                <span className="shrink-0 font-mono text-caption text-sand-600">{v.rate}% 成交会话</span>
              </div>
            </div>
          </motion.li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-sand-100 px-3.5 py-2.5">
        <p className="text-caption text-sand-600">
          <span className="font-medium text-sand-800">复盘 Agent 建议：</span>
          将 Top2 价值点前置到首轮邮件首段
        </p>
        <EvidenceChip count={2} />
      </div>
    </div>
  )
}
