import { FileText, Handshake, Lightbulb, Send, UserRoundPlus } from 'lucide-react'
import { motion } from 'framer-motion'
// ScoreTrio 随三维评分仪表一起停用（见下方注释掉的那段），恢复时把它加回这行 import。
import { EvidenceChip, VerificationBadge, type EvidenceItem } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { StageBadge } from './StageBadge'
import { getLeadPresentation, type Lead, type LocalizedLeadText } from './leads-data'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 附件（leads.md §6：图纸 chip） */
const ATTACHMENTS: Record<string, readonly { name: string; size: string }[]> = {
  bayern: [{ name: 'RFQ-2025-014.pdf', size: '2.4MB' }],
  rheinland: [{ name: originalText('模具图纸需求-brief.pdf'), size: '1.1MB' }],
  meridian: [{ name: 'supplier-questionnaire.xlsx', size: '86KB' }],
}

/** 历史会话摘要（按线索生成 3 条） */
function sessionSummaries(lead: Lead, presentation: ReturnType<typeof getLeadPresentation>, translate: ReturnType<typeof useLanguage>['t']): readonly string[] {
  const timeline = lead.timeline
  const pool = [
    translate('leads.sessionFirstEmailDelivered', { company: displayLeadText(lead.company, presentation?.company, translate) }),
    translate('leads.sessionLinkedInConnected', { contact: displayLeadText(lead.contact.name, presentation?.contactName, translate) }),
    translate('leads.sessionWhatsAppRead'),
  ]
  return timeline.length >= 4 ? pool : pool.slice(0, 2)
}

const INSIGHT_EVIDENCE: readonly EvidenceItem[] = [
  {
    file: originalText('《2024 产能与交付白皮书.pdf》'), type: 'pdf', locator: 'P.6',
    summary: originalText('精冲件标准交付周期 21 天，紧急订单可压缩至 14 天，PPAP 文件随附交付。'),
    confidence: 95, time: '2025-01-14 09:41',
  },
  {
    file: originalText('海关出口记录 2023-2024'), type: 'record',
    summary: originalText('2023-2024 年对德国出口精冲件 48 批次，平均交付周期 21 天，零批次质量索赔。'),
    confidence: 91, time: '2025-01-14 09:42',
  },
]

interface LeadDrawerProps {
  lead: Lead | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onAction: (action: 'reach' | 'quote' | 'assign', lead: Lead) => void
}

/** 客户 360 Drawer（leads.md §6，720px） */
export function LeadDrawer({ lead, open, onOpenChange, onAction }: LeadDrawerProps) {
  const { t } = useLanguage()
  const attachments = lead ? (ATTACHMENTS[lead.id] ?? []) : []
  const presentation = lead ? getLeadPresentation(lead) : undefined

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent data-lenis-prevent className="w-full gap-0 overflow-y-auto border-sand-200 bg-sand-50 p-0 sm:max-w-[720px]">
        {lead && (
          <div className="flex min-h-full flex-col">
            {/* 头部 */}
            <div className="border-b border-sand-200 bg-white px-6 pb-5 pt-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <SheetTitle className="text-h2 text-sand-900">{displayLeadText(lead.company, presentation?.company, t)}</SheetTitle>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-700">
                      <span className="font-mono text-[10px] font-medium text-sand-500">{lead.countryIso}</span>
                      {displayLeadText(lead.country, presentation?.country, t)}
                    </span>
                    <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-700">{displayLeadText(lead.role, presentation?.role, t)}</span>
                    <StageBadge stage={lead.stage} />
                  </div>
                  <p className="mt-2 text-caption text-sand-500">
                    {displayLeadText(lead.contact.name, presentation?.contactName, t)} · {displayLeadText(lead.contact.title, presentation?.contactTitle, t)}
                  </p>
                  <div className="mt-3">
                    <VerificationBadge verification={lead.verification} />
                  </div>
                </div>
              </div>
              {/*
                三维评分仪表（可信度 / 成熟度 / 优先级）暂不展示，理由同受众行的 P 角标：
                评分体系还不够完善，用仪表盘画出来最像「有依据的结论」。
                连外层卡片一起注释，避免留一个空边框盒子。
                <div className="mt-4 rounded-lg border border-sand-200 bg-sand-50 py-3">
                  <ScoreTrio scores={lead.scores} variant="gauge" />
                </div>
              */}
            </div>

            <div className="flex-1 px-6 py-5">
              {/* 增长时间线 */}
              <section>
                <h3 className="text-h3 text-sand-900">{t('leads.growthTimeline')}</h3>
                <div className="mt-3 flex flex-col">
                  {lead.timeline.map((node, i) => (
                    <motion.div
                      key={`${node.date}-${i}`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3, delay: i * 0.08, ease: EASE }}
                      className="relative flex gap-3 pb-4 last:pb-0"
                    >
                      {i < lead.timeline.length - 1 && (
                        <span className="absolute left-[5px] top-4 h-full w-px bg-sand-200" />
                      )}
                      <span
                        className={cn(
                          'relative z-10 mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2',
                          node.current ? 'border-amber-500 bg-amber-500' : 'border-pine-600 bg-white',
                        )}
                      />
                      <div className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span className="shrink-0 font-mono text-caption text-sand-500">{displayLeadText(node.date, presentation?.timeline?.[i]?.date, t)}</span>
                        <span className={cn('text-body-sm', node.current ? 'font-medium text-sand-900' : 'text-sand-700')}>
                          {displayLeadText(node.text, presentation?.timeline?.[i]?.text, t)}
                          {node.current && (
                            <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-600">
                              {t('leads.current')}
                            </span>
                          )}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </section>

              {/* 关联信息 */}
              <section className="mt-6">
                <h3 className="text-h3 text-sand-900">{t('leads.relatedInformation')}</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-sand-200 bg-white p-3.5">
                    <p className="text-caption text-sand-500">{t('leads.intentProducts')}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {lead.intentProducts.map((p) => (
                        <span key={p} className="rounded-full bg-pine-100 px-2 py-0.5 text-caption text-pine-700">
                          {p}
                        </span>
                      ))}
                    </div>
                    {lead.campaign && (
                      <>
                        <p className="mt-3 text-caption text-sand-500">{t('leads.activeCampaign')}</p>
                        <p className="mt-1 text-body-sm text-sand-800">{displayLeadText(lead.campaign, presentation?.campaign, t)}</p>
                      </>
                    )}
                  </div>
                  <div className="rounded-lg border border-sand-200 bg-white p-3.5">
                    <p className="text-caption text-sand-500">{t('leads.conversationHistory')}</p>
                    <ul className="mt-1.5 flex flex-col gap-1">
                      {sessionSummaries(lead, presentation, t).map((s) => (
                        <li key={s} className="truncate text-caption text-sand-700">· {s}</li>
                      ))}
                    </ul>
                    {attachments.length > 0 && (
                      <>
                        <p className="mt-3 text-caption text-sand-500">{t('leads.attachments')}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {attachments.map((a) => (
                            <span
                              key={a.name}
                              className="inline-flex items-center gap-1 rounded-md border border-sand-200 bg-sand-50 px-2 py-1 text-caption text-sand-700"
                            >
                              <FileText size={12} className="text-danger" />
                              {a.name}
                              <span className="font-mono text-[10px] text-sand-400">{a.size}</span>
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </section>

              {/* AI 洞察卡 */}
              <motion.section
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.2, ease: EASE }}
                className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4"
              >
                <div className="flex items-center gap-2">
                  <Lightbulb size={15} className="text-amber-500" />
                  <span className="text-body-sm font-semibold text-sand-900">{t('leads.zhiyinAgentInsight')}</span>
                  <EvidenceChip count={2} items={INSIGHT_EVIDENCE} className="ml-auto" />
                </div>
                <p className="mt-2 text-body-sm leading-6 text-sand-800">{lead.aiInsight}</p>
              </motion.section>
            </div>

            {/* 底部操作 */}
            <div className="sticky bottom-0 flex items-center gap-2 border-t border-sand-200 bg-white px-6 py-4">
              <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={() => onAction('reach', lead)}>
                <Send size={14} />
                {t('leads.startOutreach')}
              </Button>
              <Button variant="outline" onClick={() => onAction('quote', lead)}>
                <Handshake size={14} />
                {t('leads.generateQuoteMaterials')}
              </Button>
              <Button variant="ghost" className="text-sand-600" onClick={() => onAction('assign', lead)}>
                <UserRoundPlus size={14} />
                {t('leads.transferToColleague')}
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

function displayLeadText(raw: string, descriptor: LocalizedLeadText | undefined, t: ReturnType<typeof useLanguage>['t']): string {
  return descriptor ? t(descriptor.key, descriptor.vars) : raw
}
