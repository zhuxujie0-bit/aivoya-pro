import { CircleUserRound, FileSignature, Lightbulb, UserRoundPlus } from 'lucide-react'
import { motion } from 'framer-motion'
import type { ReactNode } from 'react'
import { ScoreTrio, VerificationBadge } from '@/components/shared'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'
import {
  customerOf,
  getInboxPresentation,
  type Conversation,
  type LocalizedInboxText,
} from './inbox-data'
import { CompanyAvatar } from './CompanyAvatar'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const STAGE_BADGE: Record<string, string> = {
  [originalText('新发现')]: 'bg-sand-100 text-sand-600',
  [originalText('已验证')]: 'bg-pine-100 text-pine-700',
  [originalText('已触达')]: 'bg-info-bg text-info',
  [originalText('已回复')]: 'bg-pine-600 text-white',
  [originalText('询盘中')]: 'bg-amber-500 text-white',
}

const STAGE_LABEL_KEYS: Record<string, TranslationKey> = {
  [originalText('新发现')]: 'inbox.stageNew',
  [originalText('已验证')]: 'inbox.stageVerified',
  [originalText('已触达')]: 'inbox.stageContacted',
  [originalText('已回复')]: 'inbox.stageReplied',
  [originalText('询盘中')]: 'inbox.stageInquiry',
}

function Section({ title, children, index }: { title: string; children: ReactNode; index: number }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: index * 0.08, ease: EASE }}
    >
      <h4 className="text-caption font-medium text-sand-500">{title}</h4>
      <div className="mt-2">{children}</div>
    </motion.section>
  )
}

interface CustomerPanelProps {
  conv: Conversation
  onView360: () => void
  onCreateQuote: () => void
  onTransfer: () => void
}

/** 右栏：客户画像（inbox.md §3，宽 300px） */
export function CustomerPanel({ conv, onView360, onCreateQuote, onTransfer }: CustomerPanelProps) {
  const { t } = useLanguage()
  const customer = customerOf(conv)
  const presentation = getInboxPresentation(conv)
  const stageClass = Object.hasOwn(STAGE_BADGE, customer.stage)
    ? STAGE_BADGE[customer.stage]
    : 'bg-sand-100 text-sand-600'
  return (
    <motion.aside
      key={conv.conversationId}
      initial={{ opacity: 0, x: 8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.3, ease: EASE }}
      data-lenis-prevent className="hidden w-[300px] shrink-0 flex-col overflow-y-auto border-l border-sand-200 bg-white lg:flex"
    >
      <div className="flex flex-col gap-6 p-5">
        {/* 1. 客户卡 */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: EASE }}
          className="flex flex-col items-start gap-3"
        >
          <CompanyAvatar company={customer.company} size={48} channel={conv.channel} />
          <div>
            <p className="text-body font-semibold text-sand-900">{displayText(customer.company, presentation?.customerCompany, t)}</p>
            <p className="mt-0.5 text-caption text-sand-500">
              {displayText(conv.displayName, presentation?.displayName, t)} · {displayText(customer.contact.title, presentation?.customerTitle, t)}
            </p>
            <p className="mt-0.5 break-all font-mono text-[10px] text-sand-400">{conv.customerHandle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-700">
              <span className="font-mono text-[10px] font-medium text-sand-500">{customer.countryIso}</span>
              {displayText(customer.country, presentation?.customerCountry, t)} · {displayText(conv.city, presentation?.city, t)}
            </span>
          </div>
          <VerificationBadge verification={customer.verification} />
        </motion.div>

        {/* 2. 三维评分 */}
        <Section title={t('inbox.threeDimensionScores')} index={1}>
          <div className="rounded-lg border border-sand-200 bg-sand-50 py-3">
            <ScoreTrio scores={customer.scores} variant="gauge" />
          </div>
        </Section>

        {/* 3. 意向与阶段 */}
        <Section title={t('inbox.intentAndStage')} index={2}>
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-1.5">
              <span className={cn('inline-flex h-6 items-center rounded-full px-2 text-caption font-medium', stageClass)}>
                {displayStage(customer.stage, presentation?.customerStage, t)}
              </span>
              {conv.intentProducts.map((p) => (
                <span key={p} className="rounded-full bg-pine-100 px-2 py-0.5 text-caption text-pine-700">
                  {p}
                </span>
              ))}
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-caption text-sand-500">
                  {t(conv.conversion?.state === 'estimated' ? 'inbox.estimatedConversionTendency' : 'inbox.predictedConversionProbability')}
                </span>
                <span className="font-mono text-body-sm font-semibold text-amber-600">
                  {conv.dealProbability === null ? t('inbox.insufficientEvidence') : `${conv.dealProbability}%`}
                  {conv.conversion?.state === 'estimated' && (
                    <span className="ml-1 font-sans text-[10px] font-normal text-sand-500">{t('inbox.ruleEstimateSuffix')}</span>
                  )}
                </span>
              </div>
              {conv.dealProbability !== null ? (
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sand-200">
                  <motion.div
                    className="h-full rounded-full bg-amber-500"
                    initial={{ width: 0 }}
                    animate={{ width: `${conv.dealProbability}%` }}
                    transition={{ duration: 0.7, ease: EASE }}
                  />
                </div>
              ) : null}
              {conv.conversion?.reasons?.length ? (
                <p className="mt-1.5 text-[10px] leading-4 text-sand-500" title={conv.conversion.reasons.join('；')}>
                  {t('inbox.basisPrefix')}{conv.conversion.reasons.slice(0, 2).join(' · ')}
                </p>
              ) : null}
            </div>
          </div>
        </Section>

        {/* 4. 历史触达 */}
        <Section title={t('inbox.outreachHistory')} index={3}>
          <div className="flex flex-col">
            {conv.touchTimeline.map((timelineItem, i) => (
              <div key={`${timelineItem.date}-${i}`} className="relative flex gap-2.5 pb-3 last:pb-0">
                {i < conv.touchTimeline.length - 1 && (
                  <span className="absolute left-[3.5px] top-3.5 h-full w-px bg-sand-200" />
                )}
                <span className="relative z-10 mt-1.5 h-2 w-2 shrink-0 rounded-full bg-pine-600" />
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0 font-mono text-caption text-sand-400">{timelineItem.date}</span>
                  <span className="text-caption text-sand-700">{displayText(timelineItem.text, presentation?.touchTimeline?.[i], t)}</span>
                </div>
              </div>
            ))}
          </div>
        </Section>

        {/* 5. AI 备注 */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.32, ease: EASE }}
          className="rounded-lg bg-pine-50 p-3"
        >
          <div className="flex items-center gap-1.5">
            <Lightbulb size={13} className="text-amber-500" />
            <span className="text-caption font-medium text-sand-700">{t('inbox.aiNotes')}</span>
          </div>
          <p className="mt-1.5 text-caption leading-5 text-sand-600">{conv.aiNote}</p>
        </motion.div>

        {/* 6. 快捷操作 */}
        <Section title={t('inbox.quickActions')} index={5}>
          <div className="flex flex-col">
            {[
              { icon: CircleUserRound, labelKey: 'inbox.viewCustomer360', onClick: onView360, requiresLead: true },
              { icon: FileSignature, labelKey: 'inbox.createQuoteTask', onClick: onCreateQuote },
              { icon: UserRoundPlus, labelKey: 'inbox.transferToColleague', onClick: onTransfer },
            ].map((a) => (
              <button
                key={a.labelKey}
                type="button"
                onClick={a.onClick}
                disabled={a.requiresLead && !conv.leadId}
                title={a.requiresLead && !conv.leadId ? t('inbox.noLinkedLead') : undefined}
                className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-body-sm text-sand-700 transition-colors duration-fast hover:bg-sand-100 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
              >
                <a.icon size={14} className="text-sand-400" />
                {t(a.labelKey)}
              </button>
            ))}
          </div>
        </Section>
      </div>
    </motion.aside>
  )
}

function displayText(
  source: string,
  presentation: LocalizedInboxText | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  return presentation ? t(presentation.key, presentation.vars) : source
}

function displayStage(
  source: string,
  presentation: LocalizedInboxText | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  if (presentation) return t(presentation.key, presentation.vars)
  return Object.hasOwn(STAGE_LABEL_KEYS, source) ? t(STAGE_LABEL_KEYS[source]) : source
}
