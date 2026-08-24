import { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Lightbulb, Loader2, Megaphone, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { Customer } from '@/data/mock'
import { FilterBar, useCountUp, scoreColor } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { RESULT_PROFILES, type ResultProfile } from './data'
import { resolveResultListNextAction } from './result-list-actions'
import { paginateSearchResults, searchResultPageWindow, unsavedSearchResultIds } from './result-list-pagination'

/* ============================== 结果行 ============================== */

function MatchNumber({ value }: { value: number }) {
  const { ref, value: v } = useCountUp<HTMLSpanElement>(value, { duration: 600 })
  return (
    <span ref={ref} className="font-display text-[20px] font-bold leading-none text-pine-600">
      {Math.round(v)}
    </span>
  )
}

interface ResultRowProps {
  customer: Customer
  profile: ResultProfile | undefined
  index: number
  added: boolean
  campaignDrafted: boolean
  busyAction?: 'lead' | 'campaign'
  onAdd: (id: string) => void | Promise<void>
  onDetail: (id: string) => void
  onCampaignDraft?: (id: string) => void | Promise<void>
}

function ResultRow({
  customer,
  profile,
  index,
  added,
  campaignDrafted,
  busyAction,
  onAdd,
  onDetail,
  onCampaignDraft,
}: ResultRowProps) {
  if (!profile) return null
  const match = customer.scores.credibility
  const likelihood = customer.scores.maturity
  const nextAction = resolveResultListNextAction({
    companyName: customer.company,
    isSavedToLeadPool: added,
    hasCampaignDraft: campaignDrafted,
    canCreateCampaignDraft: Boolean(onCampaignDraft),
  })
  const primaryEmail = profile.contacts.find((contact) => contact.channel === 'email')
  const contactKnown = customer.contact.name && !customer.contact.name.includes('待补全')
  const contactLine = contactKnown
    ? `${customer.contact.name} · ${customer.contact.title || customer.role}`
    : `联系人待补全 · ${customer.role}`
  const emailLine = primaryEmail?.verified && primaryEmail.value && !primaryEmail.value.includes('待补全')
    ? `邮箱 ${primaryEmail.value}`
    : '暂未返回可用邮箱'

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.09 * index }}
      className="rounded-lg border border-sand-200 bg-white p-4 transition-shadow duration-fast hover:shadow-raised"
    >
      {/* 第一行：公司 + 国家 + 角色 + 匹配度 */}
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onDetail(customer.id)}
              className="cursor-pointer truncate text-body-sm font-semibold text-sand-900 transition-colors duration-fast hover:text-pine-700"
            >
              {customer.company}
            </button>
            <span className="shrink-0 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">
              {customer.countryIso} · {customer.country}
            </span>
            {profile.discoveryTier === 'expanded' && (
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-caption text-amber-700">
                待人工核验
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-caption text-sand-500" title={`${contactLine} · ${emailLine}`}>
            {contactLine} · {emailLine}
          </p>
          <p className="mt-0.5 text-caption text-sand-400">
            {profile.city} · 员工 {profile.employees}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-center">
          <MatchNumber value={match} />
          <span className="mt-0.5 text-[10px] text-sand-500">匹配度</span>
        </div>
      </div>

      {/* 第二行：匹配理由 */}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {profile.reasons.map((r, i) => (
          <motion.span
            key={r}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.09 * index + 0.25 + 0.06 * i, duration: 0.25 }}
            className="inline-flex items-center gap-1 rounded-full bg-pine-50 px-2 py-0.5 text-caption text-pine-700"
          >
            <CheckCircle2 size={11} className="shrink-0 text-success" />
            {r}
          </motion.span>
        ))}
      </div>

      {/* 第三行：采购可能性 + 切入点 + 操作 */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-sand-200 pt-3">
        <span className="flex items-center gap-2">
          <span className="text-caption text-sand-500">采购可能性</span>
          <span className="h-1.5 w-[120px] overflow-hidden rounded-full bg-sand-200">
            <motion.span
              className="block h-full rounded-full"
              style={{ backgroundColor: scoreColor(likelihood) }}
              initial={{ width: 0 }}
              animate={{ width: `${likelihood}%` }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: 0.09 * index + 0.3 }}
            />
          </span>
          <span className="font-mono text-caption font-medium text-sand-700">{likelihood}</span>
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-caption text-sand-600">
          <Lightbulb size={13} className="shrink-0 text-amber-500" />
          <span className="truncate" title={profile.entryPoint}>{profile.entryPoint}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            disabled={added || busyAction === 'lead'}
            onClick={() => void onAdd(customer.id)}
            className={cn(
              'h-8 cursor-pointer',
              added ? 'bg-success text-white hover:bg-success' : 'bg-pine-800 text-white hover:bg-pine-700',
            )}
          >
            {busyAction === 'lead' ? (
              <>
                <Loader2 size={13} className="animate-spin" /> 入池中...
              </>
            ) : added ? (
              <>
                <Check size={13} /> 已入池
              </>
            ) : (
              <>
                <Plus size={13} /> 加入线索池
              </>
            )}
          </Button>
          {nextAction.kind === 'open_details' ? (
            <button
              type="button"
              aria-label={nextAction.ariaLabel}
              onClick={() => onDetail(customer.id)}
              className="cursor-pointer rounded-md px-2 py-1 text-body-sm text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
            >
              {nextAction.label}
            </button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={nextAction.ariaLabel}
              disabled={nextAction.disabled || busyAction === 'campaign'}
              onClick={() => void onCampaignDraft?.(customer.id)}
              className={cn(
                'h-8 border-sand-300 bg-white text-sand-700 hover:bg-sand-100',
                nextAction.kind === 'create_campaign_draft' &&
                  'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 hover:text-amber-800',
                nextAction.kind === 'campaign_draft_created' &&
                  'border-pine-200 bg-pine-50 text-pine-700 hover:bg-pine-50',
              )}
            >
              {busyAction === 'campaign' ? (
                <>
                  <Loader2 size={13} className="animate-spin" /> 生成中...
                </>
              ) : nextAction.kind === 'campaign_draft_created' ? (
                <>
                  <Check size={13} /> {nextAction.label}
                </>
              ) : (
                <>
                  <Megaphone size={13} /> {nextAction.label}
                </>
              )}
            </Button>
          )}
        </span>
      </div>
    </motion.li>
  )
}

/* ============================== 结果列表 ============================== */

interface ResultListProps {
  results: readonly Customer[]
  onDetail: (id: string) => void
  profiles?: Record<string, ResultProfile>
  savedBuyerIds?: ReadonlySet<string>
  campaignDraftBuyerIds?: ReadonlySet<string>
  onAddLead?: (id: string) => void | Promise<void>
  onCreateCampaignDraft?: (id: string) => void | Promise<void>
}

export function ResultList({
  results,
  onDetail,
  profiles = RESULT_PROFILES,
  savedBuyerIds,
  campaignDraftBuyerIds,
  onAddLead,
  onCreateCampaignDraft,
}: ResultListProps) {
  const [searchText, setSearchText] = useState('')
  const [country, setCountry] = useState('all')
  const [role, setRole] = useState('all')
  const [sort, setSort] = useState('match')
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({})
  const [draftedIds, setDraftedIds] = useState<Record<string, boolean>>({})
  const [busyActions, setBusyActions] = useState<Record<string, 'lead' | 'campaign' | undefined>>({})
  const [page, setPage] = useState(1)
  const [bulkAdding, setBulkAdding] = useState(false)

  const countries = useMemo(() => [...new Set(results.map((c) => c.country))], [results])
  const roles = useMemo(() => [...new Set(results.map((c) => c.role))], [results])

  const filtered = useMemo(() => {
    let list = results.filter((c) => {
      if (searchText && !c.company.toLowerCase().includes(searchText.toLowerCase())) return false
      if (country !== 'all' && c.country !== country) return false
      if (role !== 'all' && c.role !== role) return false
      return true
    })
    list = [...list].sort((a, b) =>
      sort === 'likelihood' ? b.scores.maturity - a.scores.maturity : b.scores.credibility - a.scores.credibility,
    )
    return list
  }, [results, searchText, country, role, sort])
  const paginated = useMemo(() => paginateSearchResults(filtered, page), [filtered, page])
  const pageNumbers = useMemo(
    () => searchResultPageWindow(paginated.currentPage, paginated.totalPages),
    [paginated.currentPage, paginated.totalPages],
  )
  const addAllIds = useMemo(
    () => unsavedSearchResultIds(filtered, savedBuyerIds, addedIds),
    [addedIds, filtered, savedBuyerIds],
  )

  useEffect(() => {
    setPage(1)
  }, [country, role, searchText, sort])

  useEffect(() => {
    if (page !== paginated.currentPage) setPage(paginated.currentPage)
  }, [page, paginated.currentPage])

  const chips = [
    ...(country !== 'all' ? [{ key: 'country', label: `国家：${country}`, onRemove: () => setCountry('all') }] : []),
    ...(role !== 'all' ? [{ key: 'role', label: `角色：${role}`, onRemove: () => setRole('all') }] : []),
  ]

  const setBusyAction = (id: string, action: 'lead' | 'campaign' | undefined) => {
    setBusyActions((prev) => {
      const next = { ...prev }
      if (action) {
        next[id] = action
      } else {
        delete next[id]
      }
      return next
    })
  }

  const onAdd = async (id: string, options: { showToast?: boolean } = {}) => {
    const showToast = options.showToast ?? true
    const c = results.find((x) => x.id === id)
    try {
      setBusyAction(id, 'lead')
      await onAddLead?.(id)
      setAddedIds((prev) => ({ ...prev, [id]: true }))
      if (showToast) {
        toast.success('已加入线索池', {
          description: `${c?.company ?? ''} 已保存。下一步点击「生成活动」打开情报包。`,
        })
      }
    } catch (error) {
      if (showToast) {
        toast.error('加入失败', {
          description: error instanceof Error ? error.message : '请重新尝试',
        })
      }
      throw error
    } finally {
      setBusyAction(id, undefined)
    }
  }

  const onAddAll = async () => {
    if (addAllIds.length === 0 || bulkAdding) {
      toast.info('没有新的线索需要入池')
      return
    }
    setBulkAdding(true)
    let successCount = 0
    let failureCount = 0
    for (const id of addAllIds) {
      try {
        await onAdd(id, { showToast: false })
        successCount += 1
      } catch {
        failureCount += 1
      }
    }
    setBulkAdding(false)
    if (failureCount > 0) {
      toast.warning('部分线索加入失败', { description: `成功 ${successCount} 条，失败 ${failureCount} 条。` })
      return
    }
    toast.success('已全部加入线索池', { description: `本次筛选的 ${successCount} 条线索已保存。` })
  }

  const onCampaignDraft = async (id: string) => {
    const c = results.find((x) => x.id === id)
    try {
      setBusyAction(id, 'campaign')
      await onCreateCampaignDraft?.(id)
      setAddedIds((prev) => ({ ...prev, [id]: true }))
      setDraftedIds((prev) => ({ ...prev, [id]: true }))
      toast.success('活动草稿已生成', {
        description: `${c?.company ?? ''} 已带入买家证据和触达角度。可到活动页审核。`,
      })
    } catch (error) {
      toast.error('生成活动失败', {
        description: error instanceof Error ? error.message : '请重新尝试',
      })
    } finally {
      setBusyAction(id, undefined)
    }
  }

  const reset = () => {
    setSearchText('')
    setCountry('all')
    setRole('all')
  }

  return (
    <div className="flex h-full flex-col">
      <FilterBar
        searchPlaceholder="搜索公司名…"
        searchValue={searchText}
        onSearchChange={setSearchText}
        chips={chips}
        onReset={reset}
        total={filtered.length}
        filters={
          <>
            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger className="h-9 w-[120px] border-sand-300 text-body-sm">
                <SelectValue placeholder="国家" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="cursor-pointer">全部国家</SelectItem>
                {countries.map((c) => (
                  <SelectItem key={c} value={c} className="cursor-pointer">{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger className="h-9 w-[140px] border-sand-300 text-body-sm">
                <SelectValue placeholder="渠道角色" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="cursor-pointer">全部角色</SelectItem>
                {roles.map((r) => (
                  <SelectItem key={r} value={r} className="cursor-pointer">{r}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-9 w-[130px] border-sand-300 text-body-sm">
                <SelectValue placeholder="排序" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="match" className="cursor-pointer">匹配度 ↓</SelectItem>
                <SelectItem value="likelihood" className="cursor-pointer">采购可能性 ↓</SelectItem>
              </SelectContent>
            </Select>
          </>
        }
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-caption text-sand-500">
        <span>
          每页最多 10 条 · 当前 {paginated.startItem}-{paginated.endItem} / 共 {paginated.totalItems} 条
        </span>
        <Button
          size="sm"
          disabled={!onAddLead || bulkAdding || addAllIds.length === 0}
          onClick={() => void onAddAll()}
          className="h-8 bg-pine-800 text-white hover:bg-pine-700 disabled:bg-sand-200 disabled:text-sand-500"
        >
          {bulkAdding ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
          {bulkAdding ? '批量入池中...' : `全部加入线索池（${addAllIds.length}）`}
        </Button>
      </div>

      <ul className="mt-3 flex flex-col gap-3">
        {paginated.items.map((c, i) => {
          const added = Boolean(addedIds[c.id] || savedBuyerIds?.has(c.id))
          const campaignDrafted = Boolean(draftedIds[c.id] || campaignDraftBuyerIds?.has(c.id))

          return (
          <ResultRow
            key={c.id}
            customer={c}
            profile={profiles[c.id]}
            index={i}
            added={added}
            campaignDrafted={campaignDrafted}
            busyAction={busyActions[c.id]}
            onAdd={onAdd}
            onDetail={onDetail}
            onCampaignDraft={onCreateCampaignDraft ? onCampaignDraft : undefined}
          />
          )
        })}
        {filtered.length === 0 && (
          <li className="rounded-lg border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">
            当前筛选无结果，试试放宽国家或角色条件。
          </li>
        )}
      </ul>

      {filtered.length > 0 && paginated.totalPages > 1 && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={paginated.currentPage === 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            className="h-8 border-sand-300 bg-white text-sand-700 hover:bg-sand-100"
          >
            <ChevronLeft size={13} />
            上一页
          </Button>
          {pageNumbers.map((pageNumber, index) => pageNumber === 'ellipsis' ? (
            <span key={`ellipsis-${index}`} aria-hidden="true" className="flex h-8 min-w-5 items-center justify-center text-caption text-sand-400">…</span>
          ) : (
            <button
              key={pageNumber}
              type="button"
              aria-current={pageNumber === paginated.currentPage ? 'page' : undefined}
              onClick={() => setPage(pageNumber)}
              className={cn(
                'h-8 min-w-8 rounded-md px-2 text-caption transition-colors duration-fast',
                pageNumber === paginated.currentPage
                  ? 'bg-pine-800 text-white'
                  : 'border border-sand-300 bg-white text-sand-700 hover:bg-sand-100',
              )}
            >
              {pageNumber}
            </button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={paginated.currentPage === paginated.totalPages}
            onClick={() => setPage((current) => Math.min(paginated.totalPages, current + 1))}
            className="h-8 border-sand-300 bg-white text-sand-700 hover:bg-sand-100"
          >
            下一页
            <ChevronRight size={13} />
          </Button>
        </div>
      )}
    </div>
  )
}
