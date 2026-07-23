import { motion } from 'framer-motion'
import {
  Building2, Clock3, Coins, Database, Euro, Linkedin, MapPin, Radar, Search as SearchIcon, User,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { AgentAvatar, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { publicProviderLabel } from '@/lib/user-facing-provider-labels'
import { SEARCH_SOURCES, type SearchStrategy } from './data'
import type { BuyerSearchUsageEstimateResult } from './buyer-connected-workflow'

const SOURCE_ICONS: Record<string, LucideIcon> = {
  importyeti: Database,
  google: SearchIcon,
  maps: MapPin,
  linkedin: Linkedin,
  apollo: Database,
}

const SOURCE_MODE_LABELS: Record<string, string> = {
  importyeti: '演示数据',
  google: '手动包',
  apollo: '手动包',
  linkedin: '手动包',
}

const colVariants = {
  hidden: { opacity: 0, y: 10 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] as [number, number, number, number], delay: 0.1 * i },
  }),
}

interface StrategyCardProps {
  strategy: SearchStrategy
  usageEstimate?: BuyerSearchUsageEstimateResult | null
  onStart: () => void
  onAdjust: () => void
}

/** 搜索策略卡（search.md Section 2：目标画像 / 搜索源 / 关键词矩阵 / 预估） */
export function StrategyCard({ strategy, usageEstimate, onStart, onAdjust }: StrategyCardProps) {
  const profileRows = [
    { icon: Building2, label: '行业', value: strategy.industry },
    { icon: User, label: '角色', value: strategy.role },
    { icon: Euro, label: '规模', value: strategy.scale },
    { icon: MapPin, label: '地区', value: strategy.region },
  ] as const

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8, height: 0, overflow: 'hidden' }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <SectionCard
        title={
          <span className="flex items-center gap-2">
            搜索策略
            <span className="text-caption font-normal text-sand-500">由</span>
            <AgentAvatar agent="lieying" size={20} />
            <AgentAvatar agent="zhiyin" size={20} />
            <span className="text-caption font-normal text-sand-500">猎影 / 知音 Agent 生成</span>
          </span>
        }
        actions={
          <button
            type="button"
            onClick={onAdjust}
            className="cursor-pointer rounded-md px-2 py-1 text-body-sm text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            调整
          </button>
        }
        contentClassName="p-5"
      >
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {/* 目标画像 */}
          <motion.div custom={0} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">目标画像</p>
            <ul className="space-y-2">
              {profileRows.map((r) => (
                <li key={r.label} className="flex items-center gap-2 text-caption">
                  <r.icon size={13} className="shrink-0 text-sand-400" />
                  <span className="w-8 shrink-0 text-sand-500">{r.label}</span>
                  <span className="min-w-0 truncate font-medium text-sand-800">{r.value}</span>
                </li>
              ))}
            </ul>
          </motion.div>

          {/* 搜索源 */}
          <motion.div custom={1} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">搜索源</p>
            <div className="grid grid-cols-2 gap-2">
              {SEARCH_SOURCES.map((s, i) => {
                const Icon = SOURCE_ICONS[s.key]
                return (
                  <div key={s.key} className="flex items-center gap-1.5 rounded-md border border-sand-200 px-2 py-1.5">
                    <Icon size={13} className="shrink-0 text-sand-500" />
                    <span className="min-w-0 flex-1 truncate text-caption text-sand-700">{s.label}</span>
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.5 + 0.15 * i, duration: 0.25, ease: [0.34, 1.56, 0.64, 1] }}
                      className="shrink-0 rounded-full bg-pine-50 px-1.5 py-0.5 text-[10px] text-pine-700"
                      title={SOURCE_MODE_LABELS[s.key] ?? '可用'}
                    >
                      {SOURCE_MODE_LABELS[s.key] ?? '可用'}
                    </motion.span>
                  </div>
                )
              })}
            </div>
            <p className="mt-2 text-caption text-success">演示不消耗 live credits · 可生成联系人、公开网页与职业网络查询包</p>
          </motion.div>

          {/* 关键词矩阵 */}
          <motion.div custom={2} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">关键词矩阵</p>
            <div className="flex flex-wrap gap-1.5">
              {strategy.keywordsDe.map((k, i) => (
                <motion.span
                  key={k}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4 + 0.06 * i, duration: 0.2 }}
                  className="rounded-full bg-pine-50 px-2 py-0.5 text-[11px] text-pine-700"
                >
                  {k}
                </motion.span>
              ))}
              {strategy.keywordsEn.map((k, i) => (
                <motion.span
                  key={k}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4 + 0.06 * (strategy.keywordsDe.length + i), duration: 0.2 }}
                  className="rounded-full bg-sand-100 px-2 py-0.5 text-[11px] text-sand-700"
                >
                  {k}
                </motion.span>
              ))}
            </div>
            <p className="mt-2 font-mono text-[11px] text-sand-500">{strategy.qualifier}</p>
          </motion.div>

          {/* 预估 */}
          <motion.div custom={3} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">预估</p>
            <ul className="space-y-2 text-caption text-sand-600">
              <li className="flex items-center gap-2">
                <Radar size={13} className="shrink-0 text-sand-400" />
                预计发现 <span className="font-mono font-medium text-sand-800">180-240</span> 家
              </li>
              <li className="flex items-center gap-2">
                <Clock3 size={13} className="shrink-0 text-sand-400" />
                预计耗时 <span className="font-mono font-medium text-sand-800">3-5</span> 分钟
              </li>
              <li className="flex items-center gap-2">
                <Coins size={13} className="shrink-0 text-sand-400" />
                {usageEstimate ? (
                  <>
                    预计消耗 <span className="font-mono font-medium text-sand-800">{usageEstimate.estimate.credits}</span> credits
                  </>
                ) : (
                  <>
                    演示消耗 <span className="font-mono font-medium text-sand-800">0</span> live credits
                  </>
                )}
              </li>
            </ul>
            {usageEstimate && (
              <p className="mt-2 rounded-md bg-pine-50 px-2 py-1 text-caption text-pine-700">
                {publicProviderLabel(usageEstimate.estimate.providerId)} 已预估 · {usageEstimate.policy.canExecute ? '可执行' : '已被用量策略拦截'}
              </p>
            )}
          </motion.div>
        </div>

        <div className="mt-5 flex items-center gap-3 border-t border-sand-200 pt-4">
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button className="cursor-pointer bg-amber-500 text-white hover:bg-amber-400" onClick={onStart}>
                  <Radar size={15} />
                  开始搜索
                </Button>
              </TooltipTrigger>
              <TooltipContent className="bg-pine-950 text-caption text-white">
                当前使用演示数据能力，不消耗外部 credits
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <button
            type="button"
            onClick={() => toast.success('已保存为定时任务', { description: '每周一 09:00 自动运行该搜索策略，结果推送至线索池' })}
            className="cursor-pointer rounded-md px-2 py-1 text-body-sm text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            保存为定时任务
          </button>
        </div>
      </SectionCard>
    </motion.div>
  )
}
