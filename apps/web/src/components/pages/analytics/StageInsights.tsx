import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { CircleCheck, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AnalyticsLoading, AnalyticsUnavailable } from './AnalyticsBlockState'
import type { CompareStage } from './CompareFunnel'

interface Insight {
  icon: LucideIcon
  edgeClass: string
  iconClass: string
  title: string
  desc: string
}

function buildInsights(funnel: CompareStage[]): Insight[] {
  const stages = funnel.slice(1).filter((stage) => stage.rateFromPrev !== null)
  const strongest = [...stages].sort((a, b) => (b.rateFromPrev ?? 0) - (a.rateFromPrev ?? 0))[0]
  const weakest = [...stages].sort((a, b) => (a.rateFromPrev ?? 0) - (b.rateFromPrev ?? 0))[0]
  const improving = [...stages].sort((a, b) => (b.deltaPt ?? 0) - (a.deltaPt ?? 0))[0]
  const indexOf = (stage: CompareStage) => funnel.findIndex((candidate) => candidate.key === stage.key)
  const previousLabel = (stage: CompareStage) => funnel[indexOf(stage) - 1]?.label ?? '上一步'

  return [
    strongest && {
      icon: CircleCheck,
      edgeClass: 'border-l-success',
      iconClass: 'text-success',
      title: `${previousLabel(strongest)}→${strongest.label} 转化 ${strongest.rateFromPrev!.toFixed(1)}%`,
      desc: '这是当前漏斗中转化率最高的阶段，结论仅基于所选时间窗内的真实记录。',
    },
    weakest && {
      icon: TriangleAlert,
      edgeClass: 'border-l-warning',
      iconClass: 'text-warning',
      title: `${previousLabel(weakest)}→${weakest.label} 转化 ${weakest.rateFromPrev!.toFixed(1)}%`,
      desc: '这是当前漏斗中转化率最低的阶段，可作为后续复盘优先观察点。',
    },
    improving && improving.deltaPt !== null && {
      icon: improving.deltaPt >= 0 ? CircleCheck : TriangleAlert,
      edgeClass: improving.deltaPt >= 0 ? 'border-l-info' : 'border-l-danger',
      iconClass: improving.deltaPt >= 0 ? 'text-info' : 'text-danger',
      title: `${improving.label}阶段较上期 ${improving.deltaPt >= 0 ? '提升' : '下降'} ${Math.abs(improving.deltaPt).toFixed(1)}pt`,
      desc: '环比只比较相邻等长时间窗，不包含基准线或人工推断。',
    },
  ].filter((item): item is Insight => Boolean(item))
}

export function StageInsights({ funnel, loading = false, error = null }: { funnel: CompareStage[] | null; loading?: boolean; error?: string | null }) {
  if (loading) return <AnalyticsLoading />
  if (error) return <AnalyticsUnavailable message={error} />
  if (!funnel) return null
  if (funnel.every((stage) => stage.value === 0)) {
    return <p className="py-10 text-center text-body-sm text-sand-500">近期开窗内没有阶段记录。</p>
  }

  const insights = buildInsights(funnel)
  return (
    <div className="flex flex-col gap-3">
      {insights.map((it, i) => {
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
      <p className="mt-auto pt-1 text-caption text-sand-500">结论由当前数据库聚合结果生成</p>
    </div>
  )
}
