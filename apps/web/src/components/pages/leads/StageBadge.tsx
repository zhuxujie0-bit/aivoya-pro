import { cn } from '@/lib/utils'
import { STAGE_META, type LeadStageEx } from './leads-data'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

const STAGE_LABEL_KEYS: Record<LeadStageEx, TranslationKey> = {
  [originalText('新发现')]: 'leads.stageNew',
  [originalText('已验证')]: 'leads.stageVerified',
  [originalText('已触达')]: 'leads.stageContacted',
  [originalText('已回复')]: 'leads.stageReplied',
  [originalText('询盘中')]: 'leads.stageInquiry',
  [originalText('成交')]: 'leads.stageWon',
  [originalText('高风险')]: 'leads.stageHighRisk',
}

/** 阶段徽章（leads.md §4：新发现 sand / 已验证 pine-100 / 已触达 info / 已回复 pine-600 白字 / 询盘中 amber-500 白字 / 成交 success / 高风险 danger） */
export function StageBadge({ stage, className }: { stage: LeadStageEx; className?: string }) {
  const { t } = useLanguage()
  const knownStage = Object.hasOwn(STAGE_META, stage) && Object.hasOwn(STAGE_LABEL_KEYS, stage)
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center whitespace-nowrap rounded-full px-2 text-caption font-medium',
        knownStage ? STAGE_META[stage].badge : 'bg-sand-100 text-sand-600',
        className,
      )}
    >
      {knownStage ? t(STAGE_LABEL_KEYS[stage]) : stage}
    </span>
  )
}
