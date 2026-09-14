import { Fragment } from 'react'
import {
  ArrowUpDown, ChevronRight, Info, Loader2, Mail, MailCheck, MoreHorizontal, Phone, Ship, UserRound, UserRoundPlus,
} from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { ScoreTrio, VerificationBadge } from '@/components/shared'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { StageBadge } from './StageBadge'
import { VerificationDetailPanel } from './VerificationDetailPanel'
import { getLeadPresentation, type Lead, type LeadSource, type LocalizedLeadText } from './leads-data'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

export type SortKey = 'priority' | 'company'
export interface SortState {
  key: SortKey
  dir: 'asc' | 'desc'
}

/** 验证中：三图标依次 shimmer 扫描（leads.md §交互补充，每图标 600ms） */
function VerifyingTrio() {
  const { t } = useLanguage()
  const icons = [Phone, MailCheck, Ship]
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-flex items-center gap-1">
        {icons.map((Icon, i) => (
          <span
            key={i}
            className="relative flex h-4 w-4 items-center justify-center overflow-hidden rounded-full bg-pine-100"
          >
            <Icon size={9} className="text-pine-600" />
            <motion.span
              className="absolute inset-y-0 w-full bg-gradient-to-r from-transparent via-white/90 to-transparent"
              initial={{ x: '-100%' }}
              animate={{ x: '100%' }}
              transition={{ duration: 0.6, delay: i * 0.6, repeat: Infinity, repeatDelay: 1.2, ease: 'linear' }}
            />
          </span>
        ))}
      </span>
      <span className="text-caption text-pine-600">{t('leads.verifying')}</span>
    </span>
  )
}

interface LeadsTableProps {
  leads: readonly Lead[]
  selected: ReadonlySet<string>
  onToggleSelect: (id: string) => void
  onToggleSelectAll: () => void
  expandedId: string | null
  onToggleExpand: (id: string) => void
  onOpenDrawer: (lead: Lead) => void
  verifying: ReadonlySet<string>
  sort: SortState
  onSort: (key: SortKey) => void
  onSendContent: (lead: Lead) => void
  onReverify: (lead: Lead) => void
  onManualReview: (lead: Lead) => void
  onRowAction: (action: 'recheck' | 'campaign' | 'export' | 'remove', lead: Lead) => void
  /** 管理员：显示「归属」列并在行内提供分配入口。 */
  showOwner?: boolean
  onAssign?: (lead: Lead) => void
  /** 线索广场：显示来源/发现时间/邮箱摘要及认领入口。 */
  showPoolDetails?: boolean
  poolDetailsForLead?: (lead: Lead) => { sourceCategory?: string; updatedAt?: string }
  showClaim?: boolean
  claiming?: ReadonlySet<string>
  claimStateForLead?: (lead: Lead) => LeadClaimState
  onClaim?: (lead: Lead) => void
}

export type LeadClaimState = 'AVAILABLE' | 'ALREADY_IN_MY_LEADS' | 'CLAIMED_BY_OTHER'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const RELATION_LABEL_KEYS: Record<NonNullable<Lead['relationTypes']>[number], TranslationKey> = {
  SEARCHED: 'leads.relationSearched',
  CLAIMED: 'leads.relationClaimed',
  IMPORTED: 'leads.relationImported',
}

const SOURCE_LABEL_KEYS: Record<LeadSource, TranslationKey> = {
  [originalText('搜索')]: 'leads.sourceSearch',
  [originalText('导入')]: 'leads.sourceImport',
  [originalText('转介绍')]: 'leads.sourceReferral',
  [originalText('买家情报')]: 'leads.sourceBuyerIntelligence',
  [originalText('手动添加')]: 'leads.sourceManual',
  [originalText('桌面端导入')]: 'leads.sourceDesktopImport',
  [originalText('海外线索')]: 'leads.sourceOverseas',
}

export function LeadsTable({
  leads, selected, onToggleSelect, onToggleSelectAll,
  expandedId, onToggleExpand, onOpenDrawer,
  verifying, sort, onSort,
  onSendContent, onReverify, onManualReview, onRowAction,
  showOwner = false, onAssign,
  showPoolDetails = false, poolDetailsForLead,
  showClaim = false, claiming, claimStateForLead, onClaim,
}: LeadsTableProps) {
  const { t } = useLanguage()
  const allSelected = leads.length > 0 && leads.every((l) => selected.has(l.id))
  const someSelected = leads.some((l) => selected.has(l.id))
  const columnCount = 9 + (showOwner ? 1 : 0) + (showPoolDetails ? 1 : 0)

  return (
    <TooltipProvider delayDuration={200}>
      <div data-lenis-prevent className="max-h-[640px] overflow-auto">
        <table className="w-full min-w-[1200px] border-collapse text-body-sm">
          <thead className="sticky top-0 z-20">
            <tr className="bg-sand-100 text-left text-caption font-medium text-sand-600">
              <th className="sticky left-0 z-30 w-[42px] bg-sand-100 py-2.5 pl-4 pr-1">
                <Checkbox
                  checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                  onCheckedChange={onToggleSelectAll}
                  aria-label={t('leads.selectAll')}
                />
              </th>
              <th className="sticky left-[42px] z-30 w-[28px] bg-sand-100" />
              <th className="sticky left-[70px] z-30 w-[300px] border-r border-sand-200 bg-sand-100 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => onSort('company')}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 hover:text-sand-900',
                    sort.key === 'company' && 'text-pine-700',
                  )}
                >
                  {t('leads.customer')}
                  <ArrowUpDown size={11} className={cn(sort.key === 'company' && sort.dir === 'asc' && 'rotate-180')} />
                </button>
              </th>
              <th className="w-[132px] bg-sand-100 px-3 py-2.5">{t('leads.actions')}</th>
              <th className="bg-sand-100 px-3 py-2.5">{t('leads.country')}</th>
              {showPoolDetails && <th className="bg-sand-100 px-3 py-2.5">{t('leads.leadInformation')}</th>}
              <th className="bg-sand-100 px-3 py-2.5">{t('leads.threeLevelVerification')}</th>
              <th className="bg-sand-100 px-3 py-2.5">
                <span className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSort('priority')}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1 hover:text-sand-900',
                      sort.key === 'priority' && 'text-pine-700',
                    )}
                  >
                    {t('leads.threeDimensionScore')}
                    <ArrowUpDown size={11} className={cn(sort.key === 'priority' && sort.dir === 'asc' && 'rotate-180')} />
                  </button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Info size={12} className="cursor-help text-sand-400" />
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-[240px] bg-pine-950 text-caption text-white">
                      {t('leads.scoreExplanation')}
                    </TooltipContent>
                  </Tooltip>
                </span>
              </th>
              <th className="bg-sand-100 px-3 py-2.5">{t('leads.stage')}</th>
              {showOwner && <th className="bg-sand-100 px-3 py-2.5">{t('leads.owner')}</th>}
              <th className="bg-sand-100 px-3 py-2.5">{t('leads.recentActivity')}</th>
            </tr>
          </thead>
          <tbody>
            <AnimatePresence initial={false}>
              {leads.map((lead, i) => {
                const isSelected = selected.has(lead.id)
                const isExpanded = expandedId === lead.id
                const isVerifying = verifying.has(lead.id)
                const presentation = getLeadPresentation(lead)
                // Actions cell, rendered between the frozen customer column and country (left-aligned).
                const actionsCell = (
                  <td className="w-[132px] px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-start gap-0.5">
                      {showClaim && onClaim && (() => {
                        const claimState = claimStateForLead?.(lead) ?? 'AVAILABLE'
                        const isClaiming = claiming?.has(lead.id) ?? false
                        return (
                          <Button
                            type="button"
                            size="sm"
                            disabled={claimState !== 'AVAILABLE' || isClaiming}
                            onClick={() => onClaim(lead)}
                            className="h-7 px-2 text-caption bg-pine-800 text-white hover:bg-pine-700 disabled:bg-sand-200 disabled:text-sand-500"
                          >
                            {isClaiming ? <Loader2 size={13} className="animate-spin" /> : null}
                            {t(claimState === 'ALREADY_IN_MY_LEADS' ? 'leads.alreadyInMyLeads' : claimState === 'CLAIMED_BY_OTHER' ? 'leads.alreadyClaimed' : isClaiming ? 'leads.claiming' : 'leads.claim')}
                          </Button>
                        )
                      })()}
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-fast group-hover:opacity-100">
                        {onAssign && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              onClick={() => onAssign(lead)}
                              aria-label={t('leads.assignSalesperson')}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-200 hover:text-pine-700"
                            >
                              <UserRoundPlus size={14} />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="bg-pine-950 text-caption text-white">{t('leads.assignSalesperson')}</TooltipContent>
                        </Tooltip>
                        )}
                        <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => onSendContent(lead)}
                            aria-label={t('leads.sendContent')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-200 hover:text-pine-700"
                          >
                            <Mail size={14} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="bg-pine-950 text-caption text-white">{t('leads.sendContent')}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => onOpenDrawer(lead)}
                            aria-label={t('leads.customer360')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-200 hover:text-pine-700"
                          >
                            <UserRound size={14} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="bg-pine-950 text-caption text-white">{t('leads.customer360')}</TooltipContent>
                        </Tooltip>
                        <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={t('leads.moreActions')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-200 hover:text-pine-700"
                          >
                            <MoreHorizontal size={14} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-40 rounded-lg">
                          <DropdownMenuItem className="cursor-pointer" onSelect={() => onRowAction('recheck', lead)}>
                            {t('leads.reverify')}
                          </DropdownMenuItem>
                          <DropdownMenuItem className="cursor-pointer" onSelect={() => onRowAction('campaign', lead)}>
                            {t('leads.addToCampaign')}
                          </DropdownMenuItem>
                          <DropdownMenuItem className="cursor-pointer" onSelect={() => onRowAction('export', lead)}>
                            {t('leads.exportBusinessCard')}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="cursor-pointer text-danger focus:text-danger"
                            onSelect={() => onRowAction('remove', lead)}
                          >
                            {t('leads.removeFromMyLeads')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  </td>
                )
                return (
                  <Fragment key={lead.id}>
                    <motion.tr
                      layout="position"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3, delay: Math.min(i, 11) * 0.04, ease: EASE }}
                      onClick={() => onOpenDrawer(lead)}
                      onDoubleClick={() => onToggleExpand(lead.id)}
                      className={cn(
                        'group h-[52px] cursor-pointer border-b border-sand-200 transition-colors duration-fast',
                        // Exactly one concrete background so the sticky (frozen) cells can inherit it.
                        isSelected ? 'bg-pine-50 shadow-[inset_2px_0_0_0_#265947]'
                          : isExpanded ? 'bg-sand-50'
                          : 'bg-white hover:bg-sand-100',
                      )}
                    >
                      <td className="sticky left-0 z-10 w-[42px] bg-inherit py-2 pl-4 pr-1" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => onToggleSelect(lead.id)}
                          aria-label={t('leads.selectCompany', { company: displayLeadText(lead.company, presentation?.company, t) })}
                        />
                      </td>
                      <td className="sticky left-[42px] z-10 w-[28px] bg-inherit pr-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onToggleExpand(lead.id)}
                          aria-label={t(isExpanded ? 'leads.collapseVerificationDetails' : 'leads.expandVerificationDetails')}
                          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-sand-400 hover:bg-sand-200 hover:text-sand-700"
                        >
                          <ChevronRight
                            size={14}
                            className={cn('transition-transform duration-base', isExpanded && 'rotate-90')}
                          />
                        </button>
                      </td>
                      <td className="sticky left-[70px] z-10 w-[300px] max-w-[300px] border-r border-sand-200 bg-inherit px-3 py-2">
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-semibold text-sand-900">{displayLeadText(lead.company, presentation?.company, t)}</span>
                          <span className="truncate text-caption text-sand-500">
                            {displayLeadText(lead.contact.name, presentation?.contactName, t)} · {displayLeadText(lead.contact.title, presentation?.contactTitle, t)} · {lead.email?.address ?? t('leads.emailPending')}
                          </span>
                          {lead.relationTypes && lead.relationTypes.length > 0 && (
                            <span className="mt-1 flex flex-wrap gap-1">
                              {lead.relationTypes.map((relationType) => (
                                <span key={relationType} className="rounded-full bg-pine-50 px-1.5 py-px text-[10px] text-pine-700">
                                  {Object.hasOwn(RELATION_LABEL_KEYS, relationType) ? t(RELATION_LABEL_KEYS[relationType]) : relationType}
                                </span>
                              ))}
                            </span>
                          )}
                        </div>
                      </td>
                      {actionsCell}
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="rounded border border-sand-200 bg-sand-100 px-1 font-mono text-[10px] font-medium leading-4 text-sand-600">
                            {lead.countryIso}
                          </span>
                          <span className="text-caption text-sand-700">{displayLeadText(lead.country, presentation?.country, t)}</span>
                        </span>
                        {showPoolDetails && <span className="mt-1 block truncate text-caption text-sand-500">{displayLeadText(lead.role, presentation?.role, t)}</span>}
                      </td>
                      {showPoolDetails && (() => {
                        const details = poolDetailsForLead?.(lead)
                        return (
                          <td className="max-w-[190px] px-3 py-2">
                            {/*
                              sourceCategory 是服务端的中文枚举值（"搜索" / "手动添加" / …），
                              同时还当筛选条件用。直接渲染它等于把内部标识符当界面文案，
                              上一轮改了映射表这一列也不会跟着变。两者都要过 displaySource。
                            */}
                            <span className="block truncate text-caption text-sand-700">{displaySource(details?.sourceCategory ?? lead.source, t)}</span>
                            {details?.updatedAt && <span className="block truncate text-caption text-sand-500">{t('leads.discoveredOn', { date: details.updatedAt.slice(0, 10) })}</span>}
                            <span className="block truncate text-caption text-sand-500">{lead.email ? t('leads.oneEmail') : t('leads.noEmail')}</span>
                          </td>
                        )
                      })()}
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        {isVerifying ? (
                          <VerifyingTrio />
                        ) : (
                          <motion.span
                            key={`v-${lead.id}-${lead.verification.join('')}`}
                            initial={{ scale: 0.7, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={{ type: 'spring', stiffness: 400, damping: 18 }}
                            className="inline-flex"
                          >
                            <VerificationBadge verification={lead.verification} />
                          </motion.span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <ScoreTrio scores={lead.scores} />
                      </td>
                      <td className="px-3 py-2">
                        <StageBadge stage={lead.stage} />
                      </td>
                      {showOwner && (
                        <td className="max-w-[120px] px-3 py-2">
                          {lead.ownerName ? (
                            <span className="inline-flex max-w-full items-center gap-1.5">
                              <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-pine-800 text-[10px] font-semibold text-white">
                                {Array.from(lead.ownerName.trim())[0] ?? '?'}
                              </span>
                              <span className="truncate text-caption text-sand-700">{lead.ownerName}</span>
                            </span>
                          ) : (
                            <span className="text-caption text-sand-400">—</span>
                          )}
                        </td>
                      )}
                      <td className="max-w-[180px] px-3 py-2">
                        <span className="block truncate text-caption text-sand-500">{displayLeadText(lead.lastActivity, presentation?.lastActivity, t)}</span>
                      </td>
                    </motion.tr>
                    <AnimatePresence>
                      {isExpanded && (
                        <tr key={`${lead.id}-expand`}>
                          <td colSpan={columnCount} className="border-b border-sand-200 bg-sand-50 p-0">
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.3, ease: EASE }}
                              className="overflow-hidden"
                            >
                              {showPoolDetails && (
                                <div className="border-b border-sand-200 px-4 py-3">
                                  <p className="line-clamp-2 text-body-sm text-sand-700">{lead.aiInsight}</p>
                                </div>
                              )}
                              <VerificationDetailPanel
                                lead={lead}
                                onReverify={onReverify}
                                onManualReview={onManualReview}
                              />
                            </motion.div>
                          </td>
                        </tr>
                      )}
                    </AnimatePresence>
                  </Fragment>
                )
              })}
            </AnimatePresence>
          </tbody>
        </table>
      </div>
    </TooltipProvider>
  )
}

function displayLeadText(raw: string, descriptor: LocalizedLeadText | undefined, t: ReturnType<typeof useLanguage>['t']): string {
  return descriptor ? t(descriptor.key, descriptor.vars) : raw
}

function displaySource(source: string, t: ReturnType<typeof useLanguage>['t']): string {
  return Object.hasOwn(SOURCE_LABEL_KEYS, source) ? t(SOURCE_LABEL_KEYS[source as LeadSource]) : source
}
