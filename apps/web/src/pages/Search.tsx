import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { History, Plus, Radar, Trash2 } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { PageHeader, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  clearSearchHistory as clearStoredSearchHistory,
  getSearchHistory,
  recordSearch,
  type SearchHistoryEntry,
} from '@/lib/search-history'
import { DEFAULT_QUERY, buildStrategy, buildTask3SearchInput, type SearchStrategy } from '@/components/pages/search/data'
import { SearchHero } from '@/components/pages/search/SearchHero'
import { StrategyCard, type SearchStrategyPresentation } from '@/components/pages/search/StrategyCard'
import { buildLocalStrategy, localPresetPresentation } from '@/components/pages/search/strategy-preset-presentation'
import { SearchProgress } from '@/components/pages/search/SearchProgress'
import { ResultMap } from '@/components/pages/search/ResultMap'
import { ResultList, type SearchResultPresentation } from '@/components/pages/search/ResultList'
import { CompanyDrawer, type BuyerDossierPresentation } from '@/components/pages/search/CompanyDrawer'
import {
  resolveConnectedBuyerApiBaseUrl,
} from '@/components/pages/search/buyer-connected-workflow'
import {
  contactsFromTask3Lead, createSearchLeadJob, createTask3Lead, enrichTask3CompanySocials,
  fetchTask3CompanyTradeDetail, getSearchLeadJobResults, getTask3LeadDetail, refreshTask3LeadContacts,
  resolveTask3CompanyTradeDetail, refreshTask3CompanyTradeDetail,
  type CompanySocialLinksDto, type CompanyTradeDetailEnvelopeDto,
} from '@/lib/search-leads/client'
import { redactProviderNames } from '@/lib/user-facing-provider-labels'
import {
  task3DisplayResultsToCustomers,
  task3DisplayResultsToDossiers,
  task3DisplayResultsToProfiles,
  task3DisplayResultsToSearchStrategy,
  task3DisplayResultToLeadInput,
  task3SearchResultToDisplayResult,
  hasTradeStats,
  type Task3DisplayResult,
} from '@/components/pages/search/task3-real-data-workflow'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey, type TranslationVars } from '@/i18n/types'

type Phase = 'idle' | 'strategy' | 'searching' | 'done'

const LOCAL_SEARCH_ERROR_TAG = 'aivoya.search.localized-error'

const COUNTRY_LABEL_KEYS = new Map<string, TranslationKey>([
  ['US', 'search.countryName.US'], ['CA', 'search.countryName.CA'], ['MX', 'search.countryName.MX'],
  ['CN', 'search.countryName.CN'], ['HK', 'search.countryName.HK'], ['TW', 'search.countryName.TW'],
  ['JP', 'search.countryName.JP'], ['KR', 'search.countryName.KR'], ['DE', 'search.countryName.DE'],
  ['GB', 'search.countryName.GB'], ['FR', 'search.countryName.FR'], ['IT', 'search.countryName.IT'],
  ['ES', 'search.countryName.ES'], ['NL', 'search.countryName.NL'], ['PL', 'search.countryName.PL'],
  ['BE', 'search.countryName.BE'], ['CH', 'search.countryName.CH'], ['SE', 'search.countryName.SE'],
  ['AT', 'search.countryName.AT'], ['CZ', 'search.countryName.CZ'], ['PT', 'search.countryName.PT'],
  ['GR', 'search.countryName.GR'], ['RU', 'search.countryName.RU'], ['TR', 'search.countryName.TR'],
  ['AE', 'search.countryName.AE'], ['SA', 'search.countryName.SA'], ['EG', 'search.countryName.EG'],
  ['ZA', 'search.countryName.ZA'], ['NG', 'search.countryName.NG'], ['IN', 'search.countryName.IN'],
  ['PK', 'search.countryName.PK'], ['BD', 'search.countryName.BD'], ['VN', 'search.countryName.VN'],
  ['TH', 'search.countryName.TH'], ['ID', 'search.countryName.ID'], ['MY', 'search.countryName.MY'],
  ['SG', 'search.countryName.SG'], ['PH', 'search.countryName.PH'], ['AU', 'search.countryName.AU'],
  ['NZ', 'search.countryName.NZ'], ['BR', 'search.countryName.BR'], ['AR', 'search.countryName.AR'],
  ['CL', 'search.countryName.CL'], ['CO', 'search.countryName.CO'],
])

const PUBLIC_SOURCE_LABEL_KEYS = new Map<string, TranslationKey>([
  ['importyeti', 'search.sourceBuyerSignals'],
  ['outscraper', 'search.providerCompanyVerification'],
  ['apollo', 'search.sourceContactEnrichment'],
  ['zerobounce', 'search.providerEmailVerification'],
  ['openai', 'search.providerAiAnalysis'],
  ['google', 'search.sourcePublicVerification'],
  ['linkedin', 'search.providerLinkedInSearch'],
  ['mock', 'search.providerDemoData'],
  ['manual', 'search.providerManualMode'],
])

interface Task3ResultSourceProvenance {
  missingContactName: boolean
  missingContactTitle: boolean
}

/** Result rows with a persisted `lead` were auto-materialized by the search API. */
// eslint-disable-next-line react-refresh/only-export-components -- exported for focused search-result tests.
export function autoSavedSearchResultIds(rawResults: readonly unknown[], rows: readonly Task3DisplayResult[]): Set<string> {
  return new Set(rows.filter((_, index) => {
    const raw = rawResults[index]
    return Boolean(raw && typeof raw === 'object' && 'lead' in raw && (raw as { lead?: unknown }).lead)
  }).map((row) => row.id))
}
type Task3SearchMessage = { message?: string; messageKey?: TranslationKey; messageVars?: TranslationVars }
type Task3SearchState = (
  | { status: 'idle'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; sourceProvenance?: ReadonlyMap<string, Task3ResultSourceProvenance>; message?: string; jobId?: string; searchedCountry?: string }
  | { status: 'running'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; sourceProvenance?: ReadonlyMap<string, Task3ResultSourceProvenance>; message?: string; jobId?: string; searchedCountry?: string }
  | { status: 'done'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; sourceProvenance?: ReadonlyMap<string, Task3ResultSourceProvenance>; message?: string; jobId?: string; searchedCountry?: string }
  | { status: 'error'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; sourceProvenance?: ReadonlyMap<string, Task3ResultSourceProvenance>; message: string; jobId?: string; searchedCountry?: string }
  ) & Task3SearchMessage

/** 客户搜索（search.md：自然语言 → 策略 → 进度 → 可解释结果 → 详情抽屉） */
export default function Search() {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [searchParams, setSearchParams] = useSearchParams()
  const [phase, setPhase] = useState<Phase>('idle')
  // Preset display follows the locale; requests keep the original query. Every
  // edit or restored query clears this provenance, even if its text is identical.
  const [queryInput, setQueryInput] = useState<{ value: string; presetKey?: TranslationKey }>({
    value: DEFAULT_QUERY,
    presetKey: 'search.queryDefault',
  })
  const query = queryInput.value
  const setQuery = useCallback((value: string, presetKey?: TranslationKey) => {
    setQueryInput({ value, presetKey })
  }, [])
  const [strategy, setStrategy] = useState<SearchStrategy | null>(null)
  const [strategyOrigin, setStrategyOrigin] = useState<'local' | 'task3' | null>(null)
  const [campaignDraftBuyerIds, setCampaignDraftBuyerIds] = useState<ReadonlySet<string>>(new Set())
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [task3Search, setTask3Search] = useState<Task3SearchState>({ status: 'idle', results: [], savedIds: new Set() })
  const [task3SavingIds, setTask3SavingIds] = useState<ReadonlySet<string>>(new Set())
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>(() => getSearchHistory())
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const task3RunRef = useRef(0)
  const restoredJobRef = useRef<string | null>(null)
  const task3ApiConfig = useMemo(() => ({
    apiBaseUrl: resolveConnectedBuyerApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
  }), [])
  const task3Primary = task3Search.status === 'done' && task3Search.results.length > 0

  const restoreSearchJob = (jobId: string, fallbackQuery?: string) => {
    restoredJobRef.current = jobId
    const runId = task3RunRef.current + 1
    task3RunRef.current = runId
    setPhase('searching')
    setTask3Search({ status: 'running', results: [], savedIds: new Set(), jobId, messageKey: 'search.restoringPreviousResults' })
    void getSearchLeadJobResults(jobId, task3ApiConfig).then((result) => {
      if (task3RunRef.current !== runId) return
      if (!result.ok) throw sourceMessageOrLocalizedError(result.error?.message, 'search.resultsUnavailable')
      const rawResults = Array.isArray(result.results) ? result.results : []
      const rows = rawResults.map(task3SearchResultToDisplayResult)
      const job = result.job && typeof result.job === 'object'
        ? result.job as { id?: string; query?: { query?: string; country?: string } }
        : {}
      const restoredQuery = job.query?.query?.trim()
      const displayQuery = restoredQuery || fallbackQuery || query
      if (displayQuery) setQuery(displayQuery)
      setTask3Search({
        status: 'done',
        results: rows,
        sourceProvenance: task3SourceProvenance(rawResults, rows),
        savedIds: autoSavedSearchResultIds(rawResults, rows),
        jobId: job.id ?? jobId,
        searchedCountry: job.query?.country,
        messageKey: 'search.resultsRestored',
        messageVars: { count: rows.length },
      })
      setStrategy(task3DisplayResultsToSearchStrategy({ query: displayQuery, results: rows }))
      setStrategyOrigin('task3')
      setCampaignDraftBuyerIds(new Set())
      setPhase(rows.length > 0 ? 'done' : 'strategy')
    }).catch((error) => {
      if (task3RunRef.current !== runId) return
      const failure = task3FailureMessage(error, 'search.restoreSearchFailed')
      setTask3Search({ status: 'error', results: [], savedIds: new Set(), jobId, ...failure })
      if (fallbackQuery) {
        setQuery(fallbackQuery)
        setStrategy(buildStrategy(fallbackQuery))
        setStrategyOrigin('local')
      }
      setPhase('strategy')
      toast.error(tRef.current('search.unableToRestoreSearch'), {
        description: failure.message || tRef.current(failure.messageKey ?? 'search.restoreSearchFailed'),
      })
    })
  }

  useEffect(() => {
    const jobId = searchParams.get('job')?.trim()
    if (!jobId || restoredJobRef.current === jobId) return
    restoreSearchJob(jobId)
  // Only a URL job change starts restoration; query is intentionally recovered from the server.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, task3ApiConfig])

  const loadTradeDetail = useCallback(async (slug: string, options?: { force?: boolean }): Promise<CompanyTradeDetailEnvelopeDto | null> => {
    if (!slug) return null
    try {
      const result = await fetchTask3CompanyTradeDetail(slug, task3ApiConfig, options)
      return result.ok && result.detail ? result : null
    } catch {
      return null
    }
  }, [task3ApiConfig])

  const resolveTradeSlug = useCallback(async (
    input: { name: string; website?: string; country?: string },
  ): Promise<string | null> => {
    if (!input.name && !input.website) return null
    try {
      const result = await resolveTask3CompanyTradeDetail(input, task3ApiConfig)
      return result.ok && result.slug ? result.slug : null
    } catch {
      return null
    }
  }, [task3ApiConfig])

  const refreshTradeDetail = useCallback(async (
    slug: string,
    idempotencyKey: string,
  ): Promise<CompanyTradeDetailEnvelopeDto | null> => {
    if (!slug || !idempotencyKey) return null
    try {
      const result = await refreshTask3CompanyTradeDetail(slug, idempotencyKey, task3ApiConfig)
      return result.ok && result.detail ? result : null
    } catch {
      return null
    }
  }, [task3ApiConfig])

  const enrichSocials = useCallback(async (input: { domain: string; name?: string; force?: boolean }): Promise<CompanySocialLinksDto | null> => {
    const result = await enrichTask3CompanySocials(input, task3ApiConfig, { force: input.force })
    if (!result.ok) throw sourceMessageOrLocalizedError(result.error?.message, 'search.socialEnrichmentFailed')
    return result.socials ?? null
  }, [task3ApiConfig])

  const refreshContacts = useCallback(async (leadId: string, options?: { force?: boolean }) => {
    const result = await refreshTask3LeadContacts(leadId, task3ApiConfig, options)
    if (!result.ok) throw sourceMessageOrLocalizedError(result.error?.message, 'search.contactRefreshFailed')
    return { contacts: result.contacts ?? [], totalContacts: result.totalContacts ?? result.contacts?.length ?? 0, skipped: result.skipped, charged: result.charged }
  }, [task3ApiConfig])
  const loadContacts = useCallback(async (leadId: string) => {
    const result = await getTask3LeadDetail(leadId, task3ApiConfig)
    if (!result.ok) throw sourceMessageOrLocalizedError(result.error?.message, 'search.contactReadFailed')
    const contacts = contactsFromTask3Lead(result.lead)
    return { contacts, totalContacts: contacts.length }
  }, [task3ApiConfig])

  const results = useMemo(() => {
    if (task3Primary) return task3DisplayResultsToCustomers(task3Search.results, task3Search.searchedCountry)
    return []
  }, [task3Primary, task3Search.results, task3Search.searchedCountry])

  const resultProfiles = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToProfiles(task3Search.results)
      return undefined
    },
    [task3Primary, task3Search.results],
  )
  const buyerDossiers = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToDossiers(task3Search.results)
      return undefined
    },
    [task3Primary, task3Search.results],
  )
  const resultPresentations = useMemo(
    () => task3ResultPresentations(results, task3Search.results, task3Search.sourceProvenance, t),
    [results, task3Search.results, task3Search.sourceProvenance, t],
  )
  const dossierPresentations = useMemo(
    () => task3DossierPresentations(task3Search.results, task3Search.sourceProvenance, t),
    [task3Search.results, task3Search.sourceProvenance, t],
  )
  const resultCountryLabels = useMemo(
    () => new Map(results.map((customer) => [
      customer.countryIso,
      resultPresentations.get(customer.id)?.countryLabel ?? customer.country,
    ])),
    [resultPresentations, results],
  )
  const activeStrategy = task3Primary
    ? task3DisplayResultsToSearchStrategy({ query, results: task3Search.results })
    : strategy
  const activeStrategyPresentation = activeStrategy
    ? searchStrategyPresentation({
      strategy: activeStrategy,
      task3: task3Primary || strategyOrigin === 'task3',
      firstResult: task3Search.results[0],
      firstResultProvenance: task3Search.results[0]
        ? task3Search.sourceProvenance?.get(task3Search.results[0].id)
        : undefined,
      t,
    })
    : undefined

  const drawerCustomer = useMemo(
    () => results.find((c) => c.id === drawerId) ?? null,
    [drawerId, results],
  )

  const generate = () => {
    if (query.trim().length === 0 || isGenerating) return
    setIsGenerating(true)
    task3RunRef.current += 1
    setTask3Search((current) => ({ ...current, status: 'idle', results: [], message: undefined, messageKey: undefined, messageVars: undefined }))
    window.setTimeout(() => {
      setStrategy(buildLocalStrategy(query, queryInput.presetKey))
      setStrategyOrigin('local')
      setCampaignDraftBuyerIds(new Set())
      setPhase('strategy')
      setIsGenerating(false)
    }, 120)
  }

  // Restore saved results read-only. Legacy entries have no job id, so they stop at the free
  // strategy screen and require a separate, explicit click before any new search can run.
  const applyHistory = (entry: SearchHistoryEntry) => {
    const clean = entry.query.trim()
    if (!clean || isGenerating) return
    setQuery(clean)
    if (entry.jobId) {
      setSearchParams({ job: entry.jobId }, { replace: true })
      restoreSearchJob(entry.jobId, clean)
      return
    }
    task3RunRef.current += 1
    setTask3Search({ status: 'idle', results: [], savedIds: new Set() })
    setStrategy(buildStrategy(clean))
    setStrategyOrigin('local')
    setCampaignDraftBuyerIds(new Set())
    setPhase('strategy')
    toast.info(tRef.current('search.unableToRestoreSearch'), {
      description: tRef.current('search.resultsUnavailable'),
    })
  }

  const clearHistory = () => {
    setSearchHistory(clearStoredSearchHistory())
    toast.info(tRef.current('search.historyCleared'))
  }

  const startSearch = () => {
    if (task3Search.status === 'running') return
    setPhase('searching')
    void runTask3RealDataSearch({ makePrimary: true })
  }

  const cancelSearch = () => {
    task3RunRef.current += 1
    setTask3Search((current) => current.status === 'running'
      ? {
        status: 'idle',
        results: current.results,
        savedIds: current.savedIds,
        jobId: current.jobId,
        messageKey: 'search.searchCancelled',
      }
      : current)
    setPhase('strategy')
  }

  const newSearch = () => {
    restoredJobRef.current = null
    setSearchParams({}, { replace: true })
    setPhase('idle')
    setStrategy(null)
    setStrategyOrigin(null)
    setCampaignDraftBuyerIds(new Set())
    task3RunRef.current += 1
    setTask3Search({ status: 'idle', results: [], savedIds: new Set() })
    window.setTimeout(() => inputRef.current?.focus(), 80)
  }

  const runTask3RealDataSearch = async (options: { makePrimary?: boolean; query?: string } = {}): Promise<boolean> => {
    const cleanQuery = (options.query ?? query).trim()
    if (!cleanQuery) return false
    const runId = task3RunRef.current + 1
    task3RunRef.current = runId
    setTask3Search((current) => ({
      ...current,
      status: 'running',
      message: undefined,
      messageKey: 'search.realBuyerSearchProgress',
      messageVars: undefined,
    }))
    const searchInput = buildTask3SearchInput(cleanQuery)
    try {
      const result = await createSearchLeadJob({
        ...searchInput,
      }, task3ApiConfig)
      if (!result.ok) {
        throw sourceMessageOrLocalizedError(result.error?.message, 'search.realDataSearchIncomplete')
      }
      const rawResults = Array.isArray(result.results) ? result.results : []
      const rows = rawResults.map(task3SearchResultToDisplayResult)
      // Search discovery persists every company as a Lead on the server. Reflect that durable state
      // immediately so the UI does not offer a second 994-request, browser-serial "batch add" that
      // can be interrupted and create duplicate manual-contact graphs.
      const autoSavedIds = autoSavedSearchResultIds(rawResults, rows)
      if (task3RunRef.current !== runId) return false
      const job = result.job && typeof result.job === 'object' ? result.job as { id?: string; cacheState?: string } : {}
      if (job.id) {
        restoredJobRef.current = job.id
        setSearchParams({ job: job.id }, { replace: true })
      }
      setTask3Search((current) => ({
        status: 'done',
        results: rows,
        sourceProvenance: task3SourceProvenance(rawResults, rows),
        savedIds: new Set([...current.savedIds, ...autoSavedIds]),
        jobId: job.id,
        searchedCountry: searchInput.country,
        messageKey: job.cacheState === 'search_cache_hit' ? 'search.cachedResultsReady' : 'search.dataSearchAndDedupComplete',
        messageVars: { count: rows.length },
      }))
      setSearchHistory(recordSearch({ query: cleanQuery, count: rows.length, jobId: job.id }))
      if (options.makePrimary && rows.length > 0) {
        setStrategy(task3DisplayResultsToSearchStrategy({ query: cleanQuery, results: rows }))
        setStrategyOrigin('task3')
        setCampaignDraftBuyerIds(new Set())
        setPhase('done')
      }
      if (options.makePrimary && rows.length === 0) {
        setPhase('strategy')
        toast.info(tRef.current('search.noMatchingCustomers'), {
          description: tRef.current('search.noMatchingCustomersDescription'),
        })
      }
      return rows.length > 0
    } catch (error) {
      if (task3RunRef.current !== runId) return false
      const failure = task3FailureMessage(error, 'search.realDataSearchFailed')
      setTask3Search((current) => ({
        ...current,
        status: 'error',
        ...failure,
      }))
      if (options.makePrimary) {
        setPhase('strategy')
        toast.error(tRef.current('search.searchDidNotComplete'), {
          description: failure.message || tRef.current(failure.messageKey ?? 'search.realDataSearchFailed'),
        })
      }
      return false
    }
  }

  const addTask3ResultToLeadPool = async (row: Task3DisplayResult) => {
    if (task3SavingIds.has(row.id) || task3Search.savedIds.has(row.id)) return
    setTask3SavingIds((current) => new Set([...current, row.id]))
    try {
      const result = await createTask3Lead(task3DisplayResultToLeadInput(row), task3ApiConfig)
      if (!result.ok) throw sourceMessageOrLocalizedError(result.error?.message, 'search.addToLeadPoolFailed')
      setTask3Search((current) => ({
        ...current,
        savedIds: new Set([...current.savedIds, row.id]),
      }))
      toast.success(tRef.current('search.addedToLeadPoolToast'), { description: tRef.current('search.savedForVerificationAndOutreach', { company: row.company }) })
    } catch (error) {
      toast.error(tRef.current('search.addToLeadPoolFailed'), {
        description: localizedErrorMessage(error, tRef.current, 'search.checkBackendConnection'),
      })
    } finally {
      setTask3SavingIds((current) => {
        const next = new Set(current)
        next.delete(row.id)
        return next
      })
    }
  }

  const addResultToLeadPool = async (id: string) => {
    const row = task3Search.results.find((item) => item.id === id)
    if (row) await addTask3ResultToLeadPool(row)
  }

  const createResultCampaignDraft = async (id: string) => {
    const row = task3Search.results.find((item) => item.id === id)
    if (!row) return
    await addTask3ResultToLeadPool(row)
    setCampaignDraftBuyerIds((current) => new Set([...current, id]))
    toast.success(tRef.current('search.campaignDraftPrepared'), { description: tRef.current('search.savedContinueToCampaign', { company: row.company }) })
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={phase === 'idle' ? 'mx-auto max-w-[1072px]' : undefined}
    >
      <Toaster position="top-right" richColors closeButton />

      {/* Section 0 — PageHeader */}
      <PageHeader
        className="mb-5 [&>div:first-child]:flex-[1_1_20rem] [&>div:last-child]:max-w-full [&>div:last-child]:flex-wrap [&_h1]:text-2xl [&_h1]:leading-tight xl:[&_h1]:text-[26px]"
        title={t('search.pageTitle')}
        description={t('search.pageDescription')}
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="border-sand-300 text-sand-700 hover:bg-sand-100">
                  <History size={15} />
                  {t('search.searchHistoryCount', { count: searchHistory.length })}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-80">
                <DropdownMenuLabel>{t('search.searchHistory')}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {searchHistory.length === 0 ? (
                  <div className="px-2 py-6 text-center text-sm text-sand-500">
                    {t('search.noSearchHistory')}
                  </div>
                ) : (
                  <>
                    {searchHistory.map((entry) => (
                      <DropdownMenuItem
                        key={entry.query}
                        className="flex cursor-pointer flex-col items-start gap-0.5"
                        onClick={() => applyHistory(entry)}
                      >
                        <span className="w-full truncate font-medium text-sand-800">{entry.query}</span>
                        <span className="text-xs text-sand-500">
                          {t('search.historyResultAndTime', {
                            count: entry.count,
                            time: localizedRelativeTime(entry.at, t),
                          })}
                        </span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="cursor-pointer text-danger focus:text-danger"
                      onClick={clearHistory}
                    >
                      <Trash2 size={14} />
                      {t('search.clearSearchHistory')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={newSearch}>
              <Plus size={15} />
              {t('search.newSearch')}
            </Button>
          </>
        }
      />

      {/* Section 1 — AI 搜索输入 */}
      <SearchHero
        ref={inputRef}
        value={queryInput.presetKey ? t(queryInput.presetKey) : query}
        onChange={setQuery}
        onGenerate={generate}
        compact={phase !== 'idle'}
        disabled={phase === 'searching' || isGenerating}
      />

      {phase === 'idle' && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="mt-4 flex items-start gap-4 rounded-xl border border-[#D6DDD2] bg-[#F5F6F0] p-4 sm:items-center sm:gap-5 sm:px-6"
        >
          <div className="shrink-0 rounded-full bg-[#E8EDE3] p-2.5 text-[#7C8D75]">
            <Radar size={32} strokeWidth={1.5} aria-hidden="true" />
          </div>
          <div className="min-w-0 sm:border-l sm:border-[#D6DDD2] sm:pl-6">
            <h2 className="text-sm font-semibold leading-6 text-pine-950">{t('search.discoverNextCustomer')}</h2>
            <p className="mt-1 max-w-[760px] text-xs leading-5 text-[#596457]">
              {t('search.discoverNextCustomerDescription')}
            </p>
          </div>
        </motion.div>
      )}

      {/* Section 2 — 搜索策略卡 */}
      <AnimatePresence>
        {phase === 'strategy' && activeStrategy && (
          <div className="mt-4" key="strategy">
            <StrategyCard
              strategy={activeStrategy}
              presentation={activeStrategyPresentation}
              onStart={startSearch}
              onAdjust={() => setPhase('idle')}
            />
          </div>
        )}
      </AnimatePresence>

      {/* Section 3 — 搜索执行进度 */}
      <AnimatePresence>
        {phase === 'searching' && (
          <SearchProgress
            key="progress"
            liveMode={task3Search.status === 'running'}
            statusMessage={task3Search.messageKey
              ? t(task3Search.messageKey, task3Search.messageVars)
              : localizedErrorMessage(task3Search.message, t)}
            onComplete={() => setPhase('done')}
            onCancel={cancelSearch}
          />
        )}
      </AnimatePresence>

      {/* Section 4 — 结果区：地图 + 可解释列表（5:7） */}
      {phase === 'done' && activeStrategy && (
        <>
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="mt-4 grid items-start gap-4 xl:grid-cols-12"
          >
            <SectionCard
              className="xl:col-span-5"
              title={t('search.resultDistribution')}
              description={t('search.resultDistributionDescription', {
                region: activeStrategyPresentation?.region ?? activeStrategy.region,
                count: results.length,
              })}
              contentClassName="p-4"
            >
              <ResultMap results={results} countryLabels={resultCountryLabels} />
            </SectionCard>
            <SectionCard
              className="xl:col-span-7"
              title={t('search.explainableResults')}
              description={t('search.explainableResultsDescription')}
              contentClassName="p-4"
            >
              <ResultList
                results={results}
                presentations={resultPresentations}
                profiles={resultProfiles}
                onDetail={setDrawerId}
                savedBuyerIds={task3Search.savedIds}
                campaignDraftBuyerIds={campaignDraftBuyerIds}
                onAddLead={addResultToLeadPool}
                onCreateCampaignDraft={createResultCampaignDraft}
              />
            </SectionCard>
          </motion.div>
        </>
      )}

      {/* Section 5 — 公司详情 Drawer */}
      <CompanyDrawer
        enableBuyerReport
        customer={drawerCustomer}
        presentations={resultPresentations}
        dossierPresentations={dossierPresentations}
        profiles={resultProfiles}
        dossiers={buyerDossiers}
        onAddLead={addResultToLeadPool}
        onCreateCampaignDraft={createResultCampaignDraft}
        loadTradeDetail={loadTradeDetail}
        resolveTradeSlug={resolveTradeSlug}
        refreshTradeDetail={refreshTradeDetail}
        onEnrichSocials={enrichSocials}
        onRefreshContacts={refreshContacts}
        loadContacts={loadContacts}
        open={drawerId !== null}
        onOpenChange={(open) => !open && setDrawerId(null)}
      />
    </motion.div>
  )
}

function task3SourceProvenance(
  rawResults: readonly unknown[],
  rows: readonly Task3DisplayResult[],
): ReadonlyMap<string, Task3ResultSourceProvenance> {
  return new Map(rows.map((row, index) => {
    const raw = rawResults[index]
    const rawRecord = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
    const contactValue = rawRecord.contact
    const contact = contactValue && typeof contactValue === 'object' && !Array.isArray(contactValue)
      ? contactValue as Record<string, unknown>
      : {}
    return [row.id, {
      missingContactName: typeof contact.fullName !== 'string' || contact.fullName.trim().length === 0,
      missingContactTitle: typeof contact.title !== 'string' || contact.title.trim().length === 0,
    }]
  }))
}

function task3ResultPresentations(
  customers: readonly ReturnType<typeof task3DisplayResultsToCustomers>[number][],
  rows: readonly Task3DisplayResult[],
  sourceProvenance: ReadonlyMap<string, Task3ResultSourceProvenance> | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): ReadonlyMap<string, SearchResultPresentation> {
  const rowsById = new Map(rows.map((row) => [row.id, row]))
  return new Map(customers.map((customer) => {
    const row = rowsById.get(customer.id)
    const provenance = sourceProvenance?.get(customer.id)
    const countryKey = COUNTRY_LABEL_KEYS.get(customer.countryIso)
    return [customer.id, {
      countryLabel: countryKey
        ? t(countryKey)
        : row && !row.country ? t('search.pendingConfirmation') : customer.country,
      primaryContactTitle: provenance?.missingContactTitle && !row?.whoToContact
        ? t('search.procurementOwnerFallback')
        : undefined,
      roleLabel: provenance?.missingContactTitle
        ? t('search.procurementOwnerFallback')
        : customer.role,
      roleHasConfirmedLocalFallback: provenance?.missingContactTitle === true,
    }]
  }))
}

function searchStrategyPresentation(input: {
  strategy: SearchStrategy
  task3: boolean
  firstResult?: Task3DisplayResult
  firstResultProvenance?: Task3ResultSourceProvenance
  t: ReturnType<typeof useLanguage>['t']
}): SearchStrategyPresentation {
  const { strategy, task3, firstResult, firstResultProvenance, t } = input
  if (task3) {
    return {
      role: !firstResult || firstResultProvenance?.missingContactTitle
        ? t('search.procurementOwnerFallback')
        : undefined,
      scale: t('search.strategyTask3Scale'),
      region: firstResult?.country ? undefined : t('search.strategyTargetMarket'),
      qualifier: t('search.strategyTask3Qualifier'),
    }
  }
  return {
    ...localPresetPresentation(strategy, t),
    scale: strategy.scale === originalText('按用户描述筛选') ? t('search.strategyScaleUserDescription') : undefined,
    region: strategy.region === originalText('目标市场') ? t('search.strategyTargetMarket') : undefined,
    qualifier: strategy.qualifier === originalText('联系人优先 · LinkedIn 可复核')
      ? t('search.strategyLinkedInQualifier')
      : undefined,
  }
}

function task3DossierPresentations(
  rows: readonly Task3DisplayResult[],
  sourceProvenance: ReadonlyMap<string, Task3ResultSourceProvenance> | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): ReadonlyMap<string, BuyerDossierPresentation> {
  return new Map(rows.map((row) => {
    const provenance = sourceProvenance?.get(row.id)
    const sourceLabels = localizedPublicSourceLabels(row.dataSources, t)
    const contactFound = provenance ? !provenance.missingContactName : undefined
    const contactRole = row.whoToContact || (!provenance?.missingContactTitle ? row.title : '')
    const metrics: BuyerDossierPresentation['tradeMetrics'] = hasTradeStats(row.tradeStats)
      ? [
        {
          label: t('search.dossierImportRecords'),
          value: row.tradeStats.shipments
            ? t(row.tradeStats.shipments === 1 ? 'search.shipmentCountOne' : 'search.shipmentCount', {
              count: row.tradeStats.shipments.toLocaleString('en-US'),
            })
            : t('search.dossierHasRecords'),
          note: t('search.dossierUsCustomsBills'),
        },
        {
          label: t('search.dossierMatchedCategory'),
          value: row.tradeStats.matchedShipments
            ? t(row.tradeStats.matchedShipments === 1 ? 'search.shipmentCountOne' : 'search.shipmentCount', { count: row.tradeStats.matchedShipments })
            : row.tradeStats.products?.length ? t('search.dossierHasMatch') : undefined,
          note: row.tradeStats.products?.length ? undefined : t('search.dossierMatchesSearchCategory'),
        },
        {
          label: t('search.dossierMainOriginPort'),
          value: row.tradeStats.originPorts?.[0] ? undefined : t('search.pendingConfirmation'),
          note: row.tradeStats.originPorts && row.tradeStats.originPorts.length > 1
            ? undefined
            : t('search.dossierOverseasShippingPort'),
        },
        {
          label: t('search.purchaseLikelihood'),
          note: contactFound === undefined
            ? undefined
            : contactFound
              ? contactRole || t('search.dossierContactFound')
              : t('search.dossierContactPending'),
        },
      ]
      : [
        { label: t('search.matchScore'), note: t('search.dossierClosedLoopScore') },
        {
          label: t('search.purchaseLikelihood'),
          value: row.buyingLikelihood ? undefined : t('search.pendingConfirmation'),
          note: row.outreachAngle ? undefined : t('search.dossierWaitingOutreachAngle'),
        },
        {
          label: t('search.dossierContact'),
          value: contactFound === undefined
            ? undefined
            : t(contactFound ? 'search.dossierContactFoundValue' : 'search.dossierContactPendingValue'),
          note: contactFound === undefined
            ? undefined
            : contactRole || t('search.dossierContinueContactDetails'),
        },
        {
          label: t('search.dossierDataCapability'),
          value: t(row.dataSources.length === 1 ? 'search.dossierSourceCountOne' : 'search.dossierSourceCount', { count: row.dataSources.length }),
          note: sourceLabels.length > 0 ? sourceLabels.join(' / ') : t('search.pendingConfirmation'),
        },
      ]
    return [row.id, {
      sourceBadge: t('search.dossierRealDataLoop'),
      confidenceLabel: row.buyingLikelihood
        ? t('search.dossierPurchaseLikelihoodValue', { value: row.buyingLikelihood })
        : t('search.dossierPurchaseLikelihoodPending'),
      freshnessLabel: sourceLabels.length > 0
        ? t('search.dossierCapabilitiesValue', { sources: sourceLabels.join(' / ') })
        : t('search.dossierCapabilitiesPending'),
      tradeMetrics: metrics,
      googleGroups: new Map([
        ['identity', {
          label: t('search.dossierGoogleIdentity'),
          purposes: [t('search.dossierGoogleConfirmCompany'), t('search.dossierGoogleVerifyWebsite')],
        }],
        ['procurement', {
          label: t('search.dossierGoogleProcurement'),
          purposes: [t('search.dossierGoogleFindSupplierEntry'), t('search.dossierGoogleVerifyContact')],
        }],
        ['timing', {
          label: t('search.dossierGoogleRecentSignals'),
          purposes: [t('search.dossierGoogleFindRecentSignals')],
        }],
      ]),
    }]
  }))
}

function localizedPublicSourceLabels(
  sourceIds: readonly string[],
  t: ReturnType<typeof useLanguage>['t'],
): string[] {
  return Array.from(new Set(sourceIds.map((sourceId) => {
    const labelKey = PUBLIC_SOURCE_LABEL_KEYS.get(sourceId.trim().toLowerCase())
    return t(labelKey ?? 'search.dossierDataCapability')
  })))
}

function sourceMessageOrLocalizedError(message: string | undefined, fallbackKey: TranslationKey): Error {
  if (message) return new Error(message)
  return Object.assign(new Error(), {
    searchErrorKind: LOCAL_SEARCH_ERROR_TAG,
    translationKey: fallbackKey,
  })
}

function localizedSearchErrorKey(error: unknown): TranslationKey | undefined {
  if (!error || typeof error !== 'object') return undefined
  const descriptor = error as { searchErrorKind?: unknown; translationKey?: unknown }
  return descriptor.searchErrorKind === LOCAL_SEARCH_ERROR_TAG && typeof descriptor.translationKey === 'string'
    ? descriptor.translationKey
    : undefined
}

function task3FailureMessage(error: unknown, fallbackKey: TranslationKey): Required<Pick<Task3SearchMessage, 'message'>> & Pick<Task3SearchMessage, 'messageKey'> {
  const messageKey = localizedSearchErrorKey(error)
  if (messageKey) return { message: '', messageKey }
  const message = error instanceof Error && error.message ? redactProviderNames(error.message) : ''
  return message ? { message, messageKey: undefined } : { message: '', messageKey: fallbackKey }
}

function localizedErrorMessage(
  error: unknown,
  t: ReturnType<typeof useLanguage>['t'],
  fallbackKey?: TranslationKey,
): string {
  const messageKey = localizedSearchErrorKey(error)
  if (messageKey) return t(messageKey)
  const message = typeof error === 'string' ? error : error instanceof Error ? error.message : ''
  if (message) return message
  return fallbackKey ? t(fallbackKey) : ''
}

function localizedRelativeTime(iso: string, t: ReturnType<typeof useLanguage>['t'], now = new Date()): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const minutes = Math.floor((now.getTime() - then) / 60_000)
  if (minutes < 1) return t('search.timeJustNow')
  if (minutes < 60) return t(minutes === 1 ? 'search.timeMinuteAgo' : 'search.timeMinutesAgo', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(hours === 1 ? 'search.timeHourAgo' : 'search.timeHoursAgo', { count: hours })
  const days = Math.floor(hours / 24)
  if (days < 30) return t(days === 1 ? 'search.timeDayAgo' : 'search.timeDaysAgo', { count: days })
  const months = Math.floor(days / 30)
  if (months < 12) return t(months === 1 ? 'search.timeMonthAgo' : 'search.timeMonthsAgo', { count: months })
  const years = Math.floor(months / 12)
  return t(years === 1 ? 'search.timeYearAgo' : 'search.timeYearsAgo', { count: years })
}
