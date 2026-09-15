import { Fragment, useEffect, useRef, useState } from 'react'
import {
  ArrowUpDown, ChevronRight, Loader2, MailCheck, MoreHorizontal, Phone, Ship, UserRoundPlus,
} from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { VerificationBadge } from '@/components/shared'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { VerificationDetailPanel } from './VerificationDetailPanel'
import { getLeadPresentation, type Lead, type LeadSource, type LocalizedLeadText } from './leads-data'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

export type SortKey = 'priority' | 'company' | 'recent'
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
  onReverify: (lead: Lead) => void
  onManualReview: (lead: Lead) => void
  /**
   * 行内「更多」菜单：重新核验 / 加入活动 / 导出名片 / 移出我的客户。
   *
   * 和同一列里的认领按钮是两件事，不要合并：认领回答「这一行归谁」，
   * 这个菜单回答「这一行能做什么」。认领是高频且需要一眼可见，所以留在外面当按钮；
   * 其余四个低频，收进菜单里不占列宽。
   */
  onRowAction?: (action: 'recheck' | 'campaign' | 'export' | 'remove', lead: Lead) => void
  /** 管理员：显示「归属」与「分配」两列。 */
  showOwner?: boolean
  onAssign?: (lead: Lead) => void
  /** 线索广场：显示来源/发现时间/邮箱摘要及认领入口。 */
  showPoolDetails?: boolean
  poolDetailsForLead?: (lead: Lead) => { sourceCategory?: string; updatedAt?: string }
  showClaim?: boolean
  claiming?: ReadonlySet<string>
  claimStateForLead?: (lead: Lead) => LeadClaimState
  onClaim?: (lead: Lead) => void
  /** 取消认领。调用方负责二次确认（正向直接执行，反向要确认）。 */
  onRelease?: (lead: Lead) => void
}

export type LeadClaimState = 'AVAILABLE' | 'ALREADY_IN_MY_LEADS' | 'CLAIMED_BY_OTHER'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/*
 * 列宽方案（行业做法：px min-width + 单一弹性列 + 容器横滚,不是「百分比永不横滚」）。
 * AG Grid / MUI DataGrid / Salesforce lightning-datatable 的默认单位都是 px,并都在
 * 总宽超出容器时出横向滚动条——百分比等比缩放没有下界,窄视口下徽章和按钮这类
 * 压不动的内容会直接溢出。所以除「客户」外每列都写死 px,客户列不写宽度,
 * 在 table-fixed 下自动吃掉全部余量（fixed 布局先满足指定宽度,剩余给 auto 列）,
 * 表格再挂一个 min-width 兜住下界。
 *
 * 粘性列的 left 偏移由同一份 COL_W 推导（见 stickyLeft）,改列宽不会再让粘性列错位。
 */
const COL_W = {
  select: 40,
  expand: 48,
  country: 112,
  business: 148,
  source: 104,
  importedAt: 108,
  /* 176 = 三枚验证图标 + 「Verified 2/3」一行放得下,英文表头也不再折成两行。 */
  verification: 176,
  owner: 120,
  assign: 72,
  status: 88,
  /* 认领按钮 + 「更多」菜单按钮并排：108 只够放按钮本身，加菜单要再给 32。 */
  actions: 140,
} as const

/** 客户列是唯一的弹性列,这是它在最窄状态下仍要保住的宽度。 */
const COMPANY_MIN_W = 232

/** 所有列统一的左右内边距,列宽可以不同但列间隙必须一致（px-3 → 列间隙恒为 24px）。 */
const CELL_X = 'px-3'

/*
 * 横向滚动时客户名称必须留在视野里。前三列一起粘住——否则客户列滑过去会在
 * 最左边露出一条「别人的内容」。偏移量从 COL_W 算,不再是写死的魔数。
 */
const STICKY_LEFT = {
  select: 0,
  expand: COL_W.select,
  company: COL_W.select + COL_W.expand,
} as const

/** 认领状态的短标签：中文 2–3 字、英文 4–5 字母,完整语义走 tooltip 与 sr-only,不占视觉宽度。 */
const CLAIM_STATUS_META: Record<LeadClaimState, { label: TranslationKey; hint: TranslationKey; badge: string }> = {
  AVAILABLE: { label: 'leads.claimStatusOpen', hint: 'leads.claimStatusOpenHint', badge: 'bg-sand-100 text-sand-700' },
  ALREADY_IN_MY_LEADS: { label: 'leads.claimStatusMine', hint: 'leads.alreadyInMyLeads', badge: 'bg-pine-100 text-pine-700' },
  CLAIMED_BY_OTHER: { label: 'leads.claimStatusTaken', hint: 'leads.claimedByOtherMember', badge: 'bg-sand-200 text-sand-500' },
}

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

/**
 * 「还能往左滑」的视觉提示。竖线/阴影本身就是这个信号,常显等于谎报——
 * antd 的 ping-left、MUI DataGrid 的 scroll shadow 都是按 scrollLeft 条件显示的。
 */
function useHorizontalScrollState(ref: React.RefObject<HTMLDivElement | null>): boolean {
  const [scrolledX, setScrolledX] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const update = () => setScrolledX(element.scrollLeft > 0)
    update()
    element.addEventListener('scroll', update, { passive: true })
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update)
      observer.observe(element)
    }
    return () => {
      element.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [ref])
  return scrolledX
}

export function LeadsTable({
  leads, selected, onToggleSelect, onToggleSelectAll,
  expandedId, onToggleExpand, onOpenDrawer,
  verifying, sort, onSort,
  onReverify, onManualReview,
  showOwner = false, onAssign,
  showPoolDetails = false, poolDetailsForLead,
  showClaim = false, claiming, claimStateForLead, onClaim, onRelease, onRowAction,
}: LeadsTableProps) {
  const { t } = useLanguage()
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrolledX = useHorizontalScrollState(scrollRef)
  const allSelected = leads.length > 0 && leads.every((l) => selected.has(l.id))
  const someSelected = leads.some((l) => selected.has(l.id))
  /*
   * 勾选 / 展开 / 客户 / 国家 / 三级验证 / 操作,再加上状态（认领）、
   * 归属 + 分配（管理员）与「主营业务 + 来源 + 导入时间」三列。
   * 「阶段」列已去掉：stage 恒为「新发现」,没有任何链路推进它。
   * 「状态」列显示的是 claimState,它会随认领 / 取消认领真的变。
   */
  const columnCount = 6 + (showClaim ? 1 : 0) + (showOwner ? 2 : 0) + (showPoolDetails ? 3 : 0)
  /* 下界 = 所有定宽列之和 + 客户列的最小宽度。低于它就横滚,而不是把徽章挤变形。 */
  const minTableWidth = COMPANY_MIN_W
    + COL_W.select + COL_W.expand + COL_W.country + COL_W.verification + COL_W.actions
    + (showClaim ? COL_W.status : 0)
    + (showOwner ? COL_W.owner + COL_W.assign : 0)
    + (showPoolDetails ? COL_W.business + COL_W.source + COL_W.importedAt : 0)
  /* 竖线只在真的滑动过之后出现,让它成为「左边还有内容」的提示而不是常驻装饰。 */
  const stickyEdge = scrolledX ? 'border-r border-sand-200 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]' : ''

  return (
    <TooltipProvider delayDuration={200}>
      <div ref={scrollRef} data-lenis-prevent className="max-h-[640px] overflow-auto">
        <table className="w-full table-fixed border-collapse text-body-sm" style={{ minWidth: minTableWidth }}>
          <thead className="sticky top-0 z-10">
            {/* 表头不截断（截断的表头没法 hover 取回全文）,长标题换行即可。 */}
            <tr className="bg-sand-100 text-left align-middle text-caption font-medium leading-tight text-sand-600">
              <th
                style={{ width: COL_W.select, left: STICKY_LEFT.select }}
                className={cn(CELL_X, 'sticky z-20 bg-sand-100 py-2.5')}
              >
                <Checkbox
                  checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                  onCheckedChange={onToggleSelectAll}
                  aria-label={t('leads.selectAll')}
                />
              </th>
              <th
                style={{ width: COL_W.expand, left: STICKY_LEFT.expand }}
                className={cn(CELL_X, 'sticky z-20 bg-sand-100 py-2.5')}
              />
              <th
                style={{ left: STICKY_LEFT.company }}
                className={cn(CELL_X, 'sticky z-20 bg-sand-100 py-2.5', stickyEdge)}
              >
                <button
                  type="button"
                  onClick={() => onSort('company')}
                  className={cn(
                    'inline-flex max-w-full cursor-pointer items-center gap-1 text-left hover:text-sand-900',
                    sort.key === 'company' && 'text-pine-700',
                  )}
                >
                  <span>{t('leads.customer')}</span>
                  <ArrowUpDown size={11} className={cn('flex-none', sort.key === 'company' && sort.dir === 'asc' && 'rotate-180')} />
                </button>
              </th>
              <th style={{ width: COL_W.country }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>{t('leads.country')}</th>
              {showPoolDetails && (
                /*
                 * 业务类型不是国家。它此前挤在国家列第二行,把一个独立维度伪装成
                 * 国家的补充说明,所以拆成自己的一列。值是数据源原文,不翻译。
                 */
                <th style={{ width: COL_W.business }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>{t('leads.primaryBusiness')}</th>
              )}
              {showPoolDetails && <th style={{ width: COL_W.source }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>{t('leads.source')}</th>}
              {showPoolDetails && (
                <th style={{ width: COL_W.importedAt }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>
                  {/* 「按导入时间倒序」的排序入口挂在导入时间这一列头上。 */}
                  <button
                    type="button"
                    onClick={() => onSort('recent')}
                    className={cn(
                      'inline-flex max-w-full cursor-pointer items-center gap-1 text-left hover:text-sand-900',
                      sort.key === 'recent' && 'text-pine-700',
                    )}
                  >
                    <span>{t('leads.importedAt')}</span>
                    <ArrowUpDown size={11} className={cn('flex-none', sort.key === 'recent' && sort.dir === 'asc' && 'rotate-180')} />
                  </button>
                </th>
              )}
              <th style={{ width: COL_W.verification }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>{t('leads.threeLevelVerification')}</th>
              {showOwner && <th style={{ width: COL_W.owner }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>{t('leads.owner')}</th>}
              {showOwner && (
                /* 分配入口不再靠悬停才浮出来：它是一个常驻的列,列头叫「分配」。 */
                <th style={{ width: COL_W.assign }} className={cn(CELL_X, 'bg-sand-100 py-2.5 text-center')}>{t('leads.assign')}</th>
              )}
              {showClaim && <th style={{ width: COL_W.status }} className={cn(CELL_X, 'bg-sand-100 py-2.5')}>{t('leads.status')}</th>}
              <th style={{ width: COL_W.actions }} className={cn(CELL_X, 'bg-sand-100 py-2.5 text-center')}>{t('leads.actions')}</th>
            </tr>
          </thead>
          <tbody>
            <AnimatePresence initial={false}>
              {leads.map((lead, i) => {
                const isSelected = selected.has(lead.id)
                const isExpanded = expandedId === lead.id
                const isVerifying = verifying.has(lead.id)
                const presentation = getLeadPresentation(lead)
                const companyText = displayLeadText(lead.company, presentation?.company, t)
                // 粘住的单元格必须自带不透明底色,否则横向滚动时下面那一列的内容会透上来。
                const stickyBg = isSelected
                  ? 'bg-pine-50'
                  : isExpanded
                    ? 'bg-sand-50'
                    : 'bg-white group-hover:bg-sand-100'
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
                        isSelected ? 'bg-pine-50 shadow-[inset_2px_0_0_0_#265947]' : 'hover:bg-sand-100',
                        isExpanded && 'bg-sand-50',
                      )}
                    >
                      <td
                        style={{ left: STICKY_LEFT.select }}
                        className={cn(CELL_X, 'sticky z-10 py-2', stickyBg)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => onToggleSelect(lead.id)}
                          aria-label={t('leads.selectCompany', { company: companyText })}
                        />
                      </td>
                      <td
                        style={{ left: STICKY_LEFT.expand }}
                        className={cn(CELL_X, 'sticky z-10 py-2', stickyBg)}
                        onClick={(e) => e.stopPropagation()}
                      >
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
                      <td
                        style={{ left: STICKY_LEFT.company }}
                        className={cn(CELL_X, 'sticky z-10 py-2', stickyBg, stickyEdge)}
                      >
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-semibold text-sand-900" title={companyText}>{companyText}</span>
                          <span className="truncate text-caption text-sand-500">
                            {displayLeadText(lead.contact.name, presentation?.contactName, t)} · {displayLeadText(lead.contact.title, presentation?.contactTitle, t)} · {lead.email?.address ?? t('leads.noEmail')}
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
                      <td className={cn(CELL_X, 'py-2')}>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="flex-none rounded border border-sand-200 bg-sand-100 px-1 font-mono text-[10px] font-medium leading-4 text-sand-600">
                            {lead.countryIso}
                          </span>
                          <span className="truncate text-caption text-sand-700" title={displayLeadText(lead.country, presentation?.country, t)}>
                            {displayLeadText(lead.country, presentation?.country, t)}
                          </span>
                        </span>
                      </td>
                      {showPoolDetails && (
                        /* 数据源返回的原始分类,保持原文——翻译数据会引入不准确。 */
                        <td className={cn(CELL_X, 'py-2')}>
                          <span
                            className="block truncate text-caption text-sand-700"
                            title={displayLeadText(lead.role, presentation?.role, t)}
                          >
                            {displayLeadText(lead.role, presentation?.role, t)}
                          </span>
                        </td>
                      )}
                      {showPoolDetails && (() => {
                        const details = poolDetailsForLead?.(lead)
                        return (
                          <>
                            <td className={cn(CELL_X, 'py-2')}>
                              {/*
                                sourceCategory 是服务端的中文枚举值（"搜索" / "手动添加" / …），
                                同时还当筛选条件用。直接渲染它等于把内部标识符当界面文案，
                                上一轮改了映射表这一列也不会跟着变。两者都要过 displaySource。
                              */}
                              <span
                                className="block truncate text-caption text-sand-700"
                                title={displaySource(details?.sourceCategory ?? lead.source, t)}
                              >
                                {displaySource(details?.sourceCategory ?? lead.source, t)}
                              </span>
                            </td>
                            <td className={cn(CELL_X, 'py-2')}>
                              {/* 列头已经说明这是导入时间,值里不再重复「发现于」。 */}
                              {details?.updatedAt
                                ? <span className="block truncate font-mono text-caption text-sand-600">{details.updatedAt.slice(0, 10)}</span>
                                : <span className="text-caption text-sand-400">—</span>}
                            </td>
                          </>
                        )
                      })()}
                      <td className={cn(CELL_X, 'py-2')} onClick={(e) => e.stopPropagation()}>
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
                      {showOwner && (
                        <td className={cn(CELL_X, 'py-2')}>
                          {lead.ownerName ? (
                            <span className="inline-flex max-w-full items-center gap-1.5">
                              <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-pine-800 text-[10px] font-semibold text-white">
                                {Array.from(lead.ownerName.trim())[0] ?? '?'}
                              </span>
                              <span className="truncate text-caption text-sand-700" title={lead.ownerName}>{lead.ownerName}</span>
                            </span>
                          ) : (
                            <span className="text-caption text-sand-400">—</span>
                          )}
                        </td>
                      )}
                      {showOwner && (
                        <td className={cn(CELL_X, 'py-2')} onClick={(e) => e.stopPropagation()}>
                          {onAssign ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  onClick={() => onAssign(lead)}
                                  aria-label={t('leads.assignSalesperson')}
                                  className="mx-auto flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-500 hover:bg-sand-200 hover:text-pine-700"
                                >
                                  <UserRoundPlus size={14} />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent side="top" className="bg-pine-950 text-caption text-white">{t('leads.assignSalesperson')}</TooltipContent>
                            </Tooltip>
                          ) : (
                            <span className="block text-center text-caption text-sand-400">—</span>
                          )}
                        </td>
                      )}
                      {showClaim && (() => {
                        const claimState = claimStateForLead?.(lead) ?? 'AVAILABLE'
                        const meta = CLAIM_STATUS_META[claimState]
                        return (
                          <td className={cn(CELL_X, 'py-2')}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  className={cn(
                                    'inline-flex h-6 max-w-full items-center whitespace-nowrap rounded-full px-2 text-caption font-medium',
                                    meta.badge,
                                  )}
                                >
                                  <span>{t(meta.label)}</span>
                                  {/* 完整语义只给读屏与 tooltip,不占列宽。 */}
                                  <span className="sr-only"> · {t(meta.hint)}</span>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="top" className="bg-pine-950 text-caption text-white">{t(meta.hint)}</TooltipContent>
                            </Tooltip>
                          </td>
                        )
                      })()}
                      <td className={cn(CELL_X, 'py-2')} onClick={(e) => e.stopPropagation()}>
                        {/*
                          操作列只放动作,状态交给「状态」列。文案因此能收到「认领 / 取消认领」
                          （英文 Claim / Release）,不会再出现 "Already in My Customers" 这种
                          把整列撑爆的句子。认领中只留转圈,名字靠 aria-label。
                        */}
                        <div className="flex items-center justify-center">
                          {showClaim && onClaim && (() => {
                            const claimState = claimStateForLead?.(lead) ?? 'AVAILABLE'
                            const isBusy = claiming?.has(lead.id) ?? false
                            const isMine = claimState === 'ALREADY_IN_MY_LEADS'
                            const takenByOther = claimState === 'CLAIMED_BY_OTHER'
                            const canToggle = !takenByOther && !(isMine && !onRelease)
                            const label = isBusy
                              ? t(isMine ? 'leads.releasing' : 'leads.claiming')
                              : t(isMine ? 'leads.release' : 'leads.claim')
                            return (
                              <Button
                                type="button"
                                size="sm"
                                /* 别人认领的那一行按钮永远点不动,可见文案仍是最短的「认领」,
                                   「为什么点不动」放进无障碍名字与 title,不占列宽。 */
                                aria-label={takenByOther ? t('leads.claimedByOtherMember') : label}
                                title={takenByOther ? t('leads.claimedByOtherMember') : undefined}
                                disabled={!canToggle || isBusy}
                                onClick={() => (isMine ? onRelease?.(lead) : onClaim(lead))}
                                className={cn(
                                  'h-7 px-2 text-caption',
                                  isMine
                                    ? 'border border-sand-300 bg-white text-sand-700 hover:bg-sand-100'
                                    : 'bg-pine-800 text-white hover:bg-pine-700',
                                  'disabled:bg-sand-200 disabled:text-sand-500',
                                )}
                              >
                                {isBusy ? <Loader2 size={13} className="animate-spin" /> : label}
                              </Button>
                            )
                          })()}
                          {/*
                            低频动作收进菜单：四个都不是每行都要用，摊平成按钮会把这一列
                            撑回原来那种「一排小图标」的样子——那正是这一轮要收掉的东西。
                          */}
                          {onRowAction && (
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
                                {/*
                                  用「加入触达活动」而不是「加入开发任务」：这个动作打开的是
                                  触达活动向导（预选这一行），和批量条里那颗按钮是同一件事，
                                  所以必须同名。「开发任务」是第 9 项另一个东西。
                                */}
                                <DropdownMenuItem className="cursor-pointer" onSelect={() => onRowAction('campaign', lead)}>
                                  {t('leads.addToOutreachCampaign')}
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
                          )}
                        </div>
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
