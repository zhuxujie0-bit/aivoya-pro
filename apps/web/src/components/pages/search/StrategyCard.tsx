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
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { SEARCH_SOURCES, type SearchStrategy } from './data'
import type { BuyerSearchUsageEstimateResult } from './buyer-connected-workflow'

const SOURCE_ICONS: Record<string, LucideIcon> = {
  importyeti: Database,
  google: SearchIcon,
  maps: MapPin,
  linkedin: Linkedin,
  apollo: Database,
}

const SOURCE_LABEL_KEYS = new Map<string, TranslationKey>(Object.entries({
  importyeti: 'search.sourceBuyerSignals',
  google: 'search.sourcePublicWeb',
  apollo: 'search.sourceContacts',
  linkedin: 'search.sourceLinkedIn',
}))

const SOURCE_MODE_KEYS = new Map<string, TranslationKey>(Object.entries({
  importyeti: 'search.sourceConnected',
  google: 'search.sourceVerifiable',
  apollo: 'search.sourceEnrichable',
  linkedin: 'search.sourceReviewable',
}))

const PROVIDER_LABEL_KEYS = new Map<string, TranslationKey>(Object.entries({
  importyeti: 'search.sourceBuyerSignals',
  outscraper: 'search.providerCompanyVerification',
  apollo: 'search.sourceContactEnrichment',
  zerobounce: 'search.providerEmailVerification',
  openai: 'search.providerAiAnalysis',
  google: 'search.sourcePublicVerification',
  linkedin: 'search.providerLinkedInSearch',
  mock: 'search.providerDemoData',
  manual: 'search.providerManualMode',
}))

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
  presentation?: SearchStrategyPresentation
  usageEstimate?: BuyerSearchUsageEstimateResult | null
  onStart: () => void
  onAdjust: () => void
}

export interface SearchStrategyPresentation {
  industry?: string
  keywordsEn?: readonly string[]
  role?: string
  scale?: string
  region?: string
  qualifier?: string
}

/** 搜索策略卡（search.md Section 2：目标画像 / 搜索源 / 关键词矩阵 / 预估） */
export function StrategyCard({ strategy, presentation, usageEstimate, onStart, onAdjust }: StrategyCardProps) {
  const { t } = useLanguage()
  const estimateProviderKey = usageEstimate
    ? PROVIDER_LABEL_KEYS.get(usageEstimate.estimate.providerId)
    : undefined
  const profileRows = [
    { icon: Building2, label: t('search.industry'), value: presentation?.industry ?? strategy.industry },
    { icon: User, label: t('search.role'), value: presentation?.role ?? strategy.role },
    { icon: Euro, label: t('search.scale'), value: presentation?.scale ?? strategy.scale },
    { icon: MapPin, label: t('search.region'), value: presentation?.region ?? strategy.region },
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
            {t('search.searchStrategy')}
            <span className="text-caption font-normal text-sand-500">{t('search.generatedBy')}</span>
            <AgentAvatar agent="lieying" size={20} />
            <AgentAvatar agent="zhiyin" size={20} />
            <span className="text-caption font-normal text-sand-500">{t('search.lieyingZhiyinGenerated')}</span>
          </span>
        }
        actions={
          <button
            type="button"
            onClick={onAdjust}
            className="cursor-pointer rounded-md px-2 py-1 text-body-sm text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            {t('search.adjust')}
          </button>
        }
        contentClassName="p-5"
      >
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {/* 目标画像 */}
          <motion.div custom={0} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">{t('search.targetProfile')}</p>
            <ul className="space-y-2">
              {profileRows.map((r) => (
                <li key={r.label} className="flex items-center gap-2 text-caption">
                  <r.icon size={13} className="shrink-0 text-sand-400" />
                  <span className="w-20 shrink-0 text-sand-500">{r.label}</span>
                  <span className="min-w-0 truncate font-medium text-sand-800" title={r.value}>{r.value}</span>
                </li>
              ))}
            </ul>
          </motion.div>

          {/* 搜索源 */}
          <motion.div custom={1} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">{t('search.searchSources')}</p>
            <div className="grid grid-cols-2 gap-2">
              {SEARCH_SOURCES.map((s, i) => {
                const Icon = SOURCE_ICONS[s.key]
                const labelKey = SOURCE_LABEL_KEYS.get(s.key)
                const modeKey = SOURCE_MODE_KEYS.get(s.key)
                const sourceLabel = labelKey ? t(labelKey) : s.label
                const sourceMode = modeKey ? t(modeKey) : t('search.sourceAvailable')
                return (
                  <div key={s.key} className="flex items-center gap-1.5 rounded-md border border-sand-200 px-2 py-1.5">
                    <Icon size={13} className="shrink-0 text-sand-500" />
                    <span className="min-w-0 flex-1 truncate text-caption text-sand-700">{sourceLabel}</span>
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.5 + 0.15 * i, duration: 0.25, ease: [0.34, 1.56, 0.64, 1] }}
                      className="shrink-0 rounded-full bg-pine-50 px-1.5 py-0.5 text-[10px] text-pine-700"
                      title={sourceMode}
                    >
                      {sourceMode}
                    </motion.span>
                  </div>
                )
              })}
            </div>
            <p className="mt-2 text-caption text-success">{t('search.confirmStrategyBeforeExecution')}</p>
          </motion.div>

          {/* 关键词矩阵 */}
          <motion.div custom={2} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">{t('search.keywordMatrix')}</p>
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
              {(presentation?.keywordsEn ?? strategy.keywordsEn).map((k, i) => (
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
            <p className="mt-2 font-mono text-[11px] text-sand-500">{presentation?.qualifier ?? strategy.qualifier}</p>
          </motion.div>

          {/* 预估 */}
          <motion.div custom={3} variants={colVariants} initial="hidden" animate="show">
            <p className="mb-2.5 text-caption font-semibold text-sand-700">{t('search.estimate')}</p>
            <ul className="space-y-2 text-caption text-sand-600">
              <li className="flex items-center gap-2">
                <Radar size={13} className="shrink-0 text-sand-400" />
                {t('search.estimatedDiscoveryPrefix')} <span className="font-mono font-medium text-sand-800">180-240</span> {t('search.companyUnit')}
              </li>
              <li className="flex items-center gap-2">
                <Clock3 size={13} className="shrink-0 text-sand-400" />
                {t('search.estimatedTimePrefix')} <span className="font-mono font-medium text-sand-800">3-5</span> {t('search.minuteUnitMany')}
              </li>
              <li className="flex items-center gap-2">
                <Coins size={13} className="shrink-0 text-sand-400" />
                {usageEstimate ? (
                  <>
                    {t('search.estimatedCreditsPrefix')} <span className="font-mono font-medium text-sand-800">{usageEstimate.estimate.credits}</span> credits
                  </>
                ) : (
                  <>
                    {t('search.afterStartPrefix')} <span className="font-mono font-medium text-sand-800">{t('search.realTime')}</span> {t('search.searchVerb')}
                  </>
                )}
              </li>
            </ul>
            {usageEstimate && (
              <p className="mt-2 rounded-md bg-pine-50 px-2 py-1 text-caption text-pine-700">
                {t('search.providerEstimateStatus', {
                  provider: estimateProviderKey
                    ? t(estimateProviderKey)
                    : publicProviderLabel(usageEstimate.estimate.providerId),
                  status: usageEstimate.policy.canExecute ? t('search.executable') : t('search.blockedByUsagePolicy'),
                })}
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
                  {t('search.startSearch')}
                </Button>
              </TooltipTrigger>
              <TooltipContent className="bg-pine-950 text-caption text-white">
                {t('search.startSearchTooltip')}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <button
            type="button"
            onClick={() => toast.success(t('search.savedScheduledTask'), { description: t('search.scheduledTaskDescription') })}
            className="cursor-pointer rounded-md px-2 py-1 text-body-sm text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            {t('search.saveScheduledTask')}
          </button>
        </div>
      </SectionCard>
    </motion.div>
  )
}
