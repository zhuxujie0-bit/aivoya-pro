import { task3ProfilePresentation } from './task3-profile-presentation'
import { useEffect, useMemo, useState, useLayoutEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Lightbulb, Loader2, Megaphone, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { Customer } from '@/data/mock'
import { FilterBar, useCountUp, scoreColor } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { evaluateCampaignEmailEligibility } from '@/lib/campaign-eligibility'
import { RESULT_PROFILES, type ResultProfile } from './data'
import { resolveResultListNextAction } from './result-list-actions'
import { paginateSearchResults, searchResultPageWindow } from './result-list-pagination'

/* ============================== 结果行 ============================== */

function MatchNumber({ value }: { value: number | null }) {
  const { ref, value: v } = useCountUp<HTMLSpanElement>(value ?? 0, { duration: 600 })
  return (
    <span ref={ref} className="font-display text-[20px] font-bold leading-none text-pine-600">
      {value === null || value <= 0 ? '—' : Math.round(v)}
    </span>
  )
}

interface ResultRowProps {
  customer: Customer
  profile: ResultProfile | undefined
  presentation?: SearchResultPresentation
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
  presentation,
  index,
  added,
  campaignDrafted,
  busyAction,
  onAdd,
  onDetail,
  onCampaignDraft,
}: ResultRowProps) {
  const { t } = useLanguage()
  if (!profile) return null
  const profilePresentation = task3ProfilePresentation(profile, t)
  const match = profile.companyMatchScore ?? (customer.scores.credibility > 0 ? customer.scores.credibility : null)
  const likelihood = customer.scores.maturity
  const primaryEmail = profile.contacts.find((contact) => contact.channel === 'email')
  const emailValue = primaryEmail?.value && !primaryEmail.value.includes(originalText('待补全')) ? primaryEmail.value : null
  const emailEligibility = evaluateCampaignEmailEligibility({ email: emailValue, verified: primaryEmail?.verified })
  const nextAction = resolveResultListNextAction({
    companyName: customer.company,
    isSavedToLeadPool: added,
    hasCampaignDraft: campaignDrafted,
    canCreateCampaignDraft: Boolean(onCampaignDraft),
  })
  const campaignBlocked = nextAction.kind === 'create_campaign_draft' && Boolean(onCampaignDraft) && !emailEligibility.eligible
  const renderedActionKind = campaignBlocked ? 'open_details' : nextAction.kind
  const contactKnown = customer.contact.name && !customer.contact.name.includes(originalText('待补全'))
  const contactLine = contactKnown
    ? `${customer.contact.name} · ${(presentation?.primaryContactTitle ?? customer.contact.title) || customer.role}`
    : t('search.contactPendingWithRole', { role: presentation?.roleLabel ?? customer.role })
  const emailLine = primaryEmail?.verified && primaryEmail.value && !primaryEmail.value.includes(originalText('待补全'))
    ? t('search.emailValue', { email: primaryEmail.value })
    : t('search.noUsableEmail')
  const nextActionLabel = campaignBlocked ? t('cx-discovery.completeEmail') : t(`search.nextAction.${nextAction.kind}.label`)
  const nextActionAria = campaignBlocked
    ? t('cx-discovery.completeEmailAria', { company: customer.company })
    : t(`search.nextAction.${nextAction.kind}.aria`, { company: customer.company })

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
              {customer.countryIso} · {presentation?.countryLabel ?? customer.country}
            </span>
            {profile.discoveryTier === 'expanded' && (
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-caption text-amber-700">
                {t('search.manualReviewRequired')}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-caption text-sand-500" title={`${contactLine} · ${emailLine}`}>
            {contactLine} · {emailLine}
          </p>
          <p className="mt-0.5 text-caption text-sand-400">
            {t('search.cityAndEmployees', { city: profilePresentation?.city ?? profile.city, employees: profilePresentation?.employees ?? profile.employees })}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-center">
          <MatchNumber value={match} />
          <span className="mt-0.5 text-[10px] text-sand-500">{t('search.matchScore')}</span>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-sand-500">
        <span>{t('cx-discovery.companyMatch', { score: match === null || match <= 0 ? t('cx-discovery.scorePending') : `${match} ${t('cx-discovery.scoreUnit')}` })}</span>
        <span>{contactKnown ? t('cx-discovery.contactComplete') : t('cx-discovery.contactPending')}</span>
        <span>{emailEligibility.eligible
          ? emailEligibility.verification === 'verified' ? t('cx-discovery.emailReachable') : t('cx-discovery.emailUnverified')
          : profile.contacts.some((contact) => contact.channel === 'linkedin' && contact.verified && contact.value) ? t('cx-discovery.linkedinReachable') : t('cx-discovery.noReachableChannel')}</span>
      </div>
      {campaignBlocked && (
        <p className="mt-1 text-caption text-amber-700" role="status">
          {t('cx-discovery.emailBlockedReason')}
        </p>
      )}

      {/* 第二行：匹配理由 */}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {profile.reasons.map((r, i) => (
          <motion.span
            key={profilePresentation?.reasons?.[i] ?? r}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.09 * index + 0.25 + 0.06 * i, duration: 0.25 }}
            className="inline-flex items-center gap-1 rounded-full bg-pine-50 px-2 py-0.5 text-caption text-pine-700"
          >
            <CheckCircle2 size={11} className="shrink-0 text-success" />
            {profilePresentation?.reasons?.[i] ?? r}
          </motion.span>
        ))}
      </div>

      {/* 第三行：采购可能性 + 切入点 + 操作 */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-sand-200 pt-3">
        <span className="flex items-center gap-2">
          <span className="text-caption text-sand-500">{t('search.purchaseLikelihood')}</span>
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
          <span className="truncate" title={profilePresentation?.entryPoint ?? profile.entryPoint}>{profilePresentation?.entryPoint ?? profile.entryPoint}</span>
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
                <Loader2 size={13} className="animate-spin" /> {t('search.addingToPool')}
              </>
            ) : added ? (
              <>
                <Check size={13} /> {t('search.alreadyInMyLeads')}
              </>
            ) : (
              <>
                <Plus size={13} /> {t('search.addToLeadPool')}
              </>
            )}
          </Button>
          {renderedActionKind === 'open_details' ? (
            <button
              type="button"
              aria-label={nextActionAria}
              onClick={() => onDetail(customer.id)}
              className="cursor-pointer rounded-md px-2 py-1 text-body-sm text-sand-500 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
            >
              {nextActionLabel}
            </button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={nextActionAria}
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
                  <Loader2 size={13} className="animate-spin" /> {t('search.generating')}
                </>
              ) : nextAction.kind === 'campaign_draft_created' ? (
                <>
                  <Check size={13} /> {nextActionLabel}
                </>
              ) : (
                <>
                  <Megaphone size={13} /> {nextActionLabel}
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
  presentations?: ReadonlyMap<string, SearchResultPresentation>
  onDetail: (id: string) => void
  profiles?: Record<string, ResultProfile>
  savedBuyerIds?: ReadonlySet<string>
  campaignDraftBuyerIds?: ReadonlySet<string>
  onAddLead?: (id: string) => void | Promise<void>
  onCreateCampaignDraft?: (id: string) => void | Promise<void>
}

export interface SearchResultPresentation {
  countryLabel?: string
  primaryContactTitle?: string
  roleLabel?: string
  roleHasConfirmedLocalFallback?: boolean
}

export function ResultList({
  results,
  presentations,
  onDetail,
  profiles = RESULT_PROFILES,
  savedBuyerIds,
  campaignDraftBuyerIds,
  onAddLead,
  onCreateCampaignDraft,
}: ResultListProps) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [searchText, setSearchText] = useState('')
  const [country, setCountry] = useState('all')
  const [role, setRole] = useState('all')
  const [sort, setSort] = useState('match')
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({})
  const [draftedIds, setDraftedIds] = useState<Record<string, boolean>>({})
  const [busyActions, setBusyActions] = useState<Record<string, 'lead' | 'campaign' | undefined>>({})
  const [page, setPage] = useState(1)

  const countries = useMemo(() => [...new Set(results.map((c) => c.country))], [results])
  const countryOptions = useMemo(() => countries.map((value) => {
    const customer = results.find((result) => result.country === value)
    return {
      value,
      label: customer ? presentations?.get(customer.id)?.countryLabel ?? value : value,
    }
  }), [countries, presentations, results])
  const roles = useMemo(() => [...new Set(results.map((c) => c.role))], [results])
  const roleOptions = useMemo(() => roles.map((value) => {
    const groupedResults = results.filter((result) => result.role === value)
    const allUseLocalFallback = groupedResults.length > 0 && groupedResults.every(
      (result) => presentations?.get(result.id)?.roleHasConfirmedLocalFallback === true,
    )
    return {
      value,
      label: allUseLocalFallback
        ? presentations?.get(groupedResults[0].id)?.roleLabel ?? value
        : value,
    }
  }), [presentations, results, roles])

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

  useEffect(() => {
    setPage(1)
  }, [country, role, searchText, sort])

  useEffect(() => {
    if (page !== paginated.currentPage) setPage(paginated.currentPage)
  }, [page, paginated.currentPage])

  const chips = [
    ...(country !== 'all' ? [{
      key: 'country',
      label: t('search.filterCountryValue', {
        country: countryOptions.find((option) => option.value === country)?.label ?? country,
      }),
      onRemove: () => setCountry('all'),
    }] : []),
    ...(role !== 'all' ? [{
      key: 'role',
      label: t('search.filterRoleValue', {
        role: roleOptions.find((option) => option.value === role)?.label ?? role,
      }),
      onRemove: () => setRole('all'),
    }] : []),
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
        toast.success(tRef.current('search.addedToLeadPoolToast'), {
          description: tRef.current('search.addedToLeadPoolDescription', { company: c?.company ?? '' }),
        })
      }
    } catch (error) {
      if (showToast) {
        toast.error(tRef.current('search.addFailed'), {
          description: error instanceof Error ? error.message : tRef.current('search.tryAgain'),
        })
      }
      throw error
    } finally {
      setBusyAction(id, undefined)
    }
  }

  const onCampaignDraft = async (id: string) => {
    const c = results.find((x) => x.id === id)
    try {
      setBusyAction(id, 'campaign')
      await onCreateCampaignDraft?.(id)
      setAddedIds((prev) => ({ ...prev, [id]: true }))
      setDraftedIds((prev) => ({ ...prev, [id]: true }))
      toast.success(tRef.current('search.campaignDraftGenerated'), {
        description: tRef.current('search.campaignDraftGeneratedDescription', { company: c?.company ?? '' }),
      })
    } catch (error) {
      toast.error(tRef.current('search.campaignGenerationFailed'), {
        description: error instanceof Error ? error.message : tRef.current('search.tryAgain'),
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
        searchPlaceholder={t('search.searchCompanyPlaceholder')}
        searchValue={searchText}
        onSearchChange={setSearchText}
        chips={chips}
        onReset={reset}
        total={filtered.length}
        filters={
          <>
            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger className="h-9 w-[120px] border-sand-300 text-body-sm">
                <SelectValue placeholder={t('search.country')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="cursor-pointer">{t('search.allCountries')}</SelectItem>
                {countryOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="cursor-pointer">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger className="h-9 w-[140px] border-sand-300 text-body-sm">
                <SelectValue placeholder={t('search.channelRole')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="cursor-pointer">{t('search.allRoles')}</SelectItem>
                {roleOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="cursor-pointer">{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-9 w-[130px] border-sand-300 text-body-sm">
                <SelectValue placeholder={t('search.sort')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="match" className="cursor-pointer">{t('search.sortMatchDescending')}</SelectItem>
                <SelectItem value="likelihood" className="cursor-pointer">{t('search.sortLikelihoodDescending')}</SelectItem>
              </SelectContent>
            </Select>
          </>
        }
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-caption text-sand-500">
        <span>
          {t('search.paginationSummary', { start: paginated.startItem, end: paginated.endItem, total: paginated.totalItems })}
        </span>
        <span>{t('search.autoAddedToMyLeads')}</span>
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
            presentation={presentations?.get(c.id)}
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
            {t('search.noFilteredResults')}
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
            {t('search.previousPage')}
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
            {t('search.nextPage')}
            <ChevronRight size={13} />
          </Button>
        </div>
      )}
    </div>
  )
}
