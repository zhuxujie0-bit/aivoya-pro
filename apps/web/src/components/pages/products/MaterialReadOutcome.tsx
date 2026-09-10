import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'

import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { cn } from '@/lib/utils'
import type { ProductEvidenceOutcome } from './product-evidence'

/**
 * 「这份资料读到了什么」——挂在资料本身上的读取结论。
 *
 * 它原来是一整块「资料读取结果」面板的抬头，那块面板把抽取出来的每条原文又铺了一遍，
 * 和下面的「已解析知识」重复，所以整块撤了。但结论本身不重复：只有它回答
 * 「这份 PDF 是只读了文字，还是图片也读了」。
 *
 * 于是按通行做法把状态放回它描述的那个对象旁边——文件行上的一枚状态标，
 * 就像网盘和文档系统里每个文件自己带着「已同步 / 处理中 / 失败」。
 * 两处入口（产品资料库的上传队列、产品详情的资料列表）共用这一个组件，
 * 免得同一件事在两个地方长成两个样子。
 *
 * 成功态克制、异常态展开：读完整时只留一枚安静的标；读了一半或没读到时才补一句
 * 为什么——例外才值得占版面，正常态不该反复邀功。
 */

const OUTCOME_LABEL_KEY: Readonly<Record<ProductEvidenceOutcome, TranslationKey>> = {
  COMPLETE: 'products.evidenceOutcomeComplete',
  PARTIAL: 'products.evidenceOutcomePartial',
  NEEDS_REVIEW: 'products.evidenceOutcomePartial',
  NEEDS_OCR: 'products.evidenceOutcomeNeedsOcr',
  NEEDS_VISION: 'products.evidenceOutcomeNeedsVision',
  UNUSABLE: 'products.evidenceOutcomeUnusable',
}

const OUTCOME_DESCRIPTION_KEY: Readonly<Record<ProductEvidenceOutcome, TranslationKey>> = {
  COMPLETE: 'products.evidenceOutcomeCompleteDescription',
  PARTIAL: 'products.evidenceOutcomePartialDescription',
  NEEDS_REVIEW: 'products.evidenceOutcomePartialDescription',
  NEEDS_OCR: 'products.evidenceOutcomeNeedsOcrDescription',
  NEEDS_VISION: 'products.evidenceOutcomeNeedsVisionDescription',
  UNUSABLE: 'products.evidenceOutcomeUnusableDescription',
}

const OUTCOME_TONE: Readonly<Record<ProductEvidenceOutcome, string>> = {
  COMPLETE: 'border-success/30 bg-success-bg text-success',
  PARTIAL: 'border-info/30 bg-info-bg text-info',
  NEEDS_REVIEW: 'border-info/30 bg-info-bg text-info',
  NEEDS_OCR: 'border-info/30 bg-info-bg text-info',
  NEEDS_VISION: 'border-info/30 bg-info-bg text-info',
  UNUSABLE: 'border-danger/30 bg-danger/5 text-danger',
}

/** 「正在读取图片…」这两种是进行时，图标该是转的，不是一个勾。 */
const IN_PROGRESS: ReadonlySet<ProductEvidenceOutcome> = new Set(['NEEDS_OCR', 'NEEDS_VISION'])

export interface MaterialReadOutcomeProps {
  outcome: ProductEvidenceOutcome
  /**
   * 读完整时是否也把那句说明写出来。上传队列里刚读完值得说一句，
   * 资料列表里几十行都写就成了噪音。
   */
  describeSuccess?: boolean
  className?: string
}

export function MaterialReadOutcome({ outcome, describeSuccess = false, className }: MaterialReadOutcomeProps) {
  const { t } = useLanguage()
  const clean = outcome === 'COMPLETE'
  const inProgress = IN_PROGRESS.has(outcome)
  const Icon = outcome === 'UNUSABLE' ? AlertTriangle : inProgress ? Loader2 : CheckCircle2

  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
          OUTCOME_TONE[outcome],
        )}
      >
        <Icon size={11} className={inProgress ? 'animate-spin' : undefined} />
        {t(OUTCOME_LABEL_KEY[outcome])}
      </span>
      {(!clean || describeSuccess) && (
        <span className="text-caption text-sand-500">{t(OUTCOME_DESCRIPTION_KEY[outcome])}</span>
      )}
    </span>
  )
}
