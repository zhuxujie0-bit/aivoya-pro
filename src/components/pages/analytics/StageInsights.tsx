import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { CircleCheck, Clock3, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Insight {
  icon: LucideIcon
  edgeClass: string
  iconClass: string
  title: string
  desc: string
}

/** 阶段洞察（analytics.md §2 右卡：复盘 Agent 结论 3 条） */
const INSIGHTS: readonly Insight[] = [
  {
    icon: CircleCheck,
    edgeClass: 'border-l-success',
    iconClass: 'text-success',
    title: '验证→触达 转化 55.9%，高于基准 12pt',
    desc: '三级验证过滤有效，触达名单质量持续提升。',
  },
  {
    icon: TriangleAlert,
    edgeClass: 'border-l-warning',
    iconClass: 'text-warning',
    title: '打开→回复 18.6%，LinkedIn 渠道显著领先（21.4%）',
    desc: '建议制造商客群预算向 LinkedIn 倾斜。',
  },
  {
    icon: Clock3,
    edgeClass: 'border-l-info',
    iconClass: 'text-info',
    title: '询盘→成交 9.0%，瓶颈在报价响应时长（平均 26h）',
    desc: '建议启用 AI 报价草稿，将首响压缩至 2h 内。',
  },
]

export function StageInsights() {
  return (
    <div className="flex flex-col gap-3">
      {INSIGHTS.map((it, i) => {
        const Icon = it.icon
        return (
          <motion.div
            key={it.title}
            initial={{ opacity: 0, x: 16 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.4, delay: 0.2 + i * 0.1, ease: [0.16, 1, 0.3, 1] }}
            className={cn('rounded-lg border border-l-2 border-sand-200 bg-sand-50 p-3.5', it.edgeClass)}
          >
            <div className="flex items-start gap-2">
              <Icon size={15} className={cn('mt-0.5 shrink-0', it.iconClass)} />
              <p className="text-body-sm font-medium leading-5 text-sand-900">{it.title}</p>
            </div>
            <p className="mt-1.5 pl-6 text-caption leading-relaxed text-sand-600">{it.desc}</p>
          </motion.div>
        )
      })}
      <p className="mt-auto pt-1 text-caption text-sand-500">结论由 复盘 Agent 生成 · 基于本期 vs 上期对比</p>
    </div>
  )
}
