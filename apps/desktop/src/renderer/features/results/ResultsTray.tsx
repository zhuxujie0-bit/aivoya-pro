import { Building2, Check, Filter, Globe2, Mail, Phone, Search, UploadCloud, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AivoyaDesktopBridge, DuplicateGroupSchema } from '../../../shared/ipc.js'
import type { z } from 'zod'
import { CandidateTable } from './CandidateTable.js'
import { DuplicateResolver } from './DuplicateResolver.js'
import { EvidenceDrawer } from './EvidenceDrawer.js'
import { ImportDialog } from './ImportDialog.js'
import { filterCandidates, resultMetrics, type ResultFilters, type ReviewCandidate } from './results-filter.js'
import { useT } from '../../i18n/use-locale.js'
import type { Translate } from '../../i18n/i18n.js'
import type { MessageKey } from '../../i18n/messages.zh.js'

const defaultFilters: ResultFilters = {
  hasEmail: false,
  hasPhone: false,
  hasWebsite: false,
  duplicate: 'all',
  minimumConfidence: 0,
  roles: [],
  sources: [],
}

export function ResultsTray({
  bridge,
  taskId,
  expanded,
  onExpandedChange,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly taskId?: string
  readonly expanded: boolean
  readonly onExpandedChange: (expanded: boolean) => void
}) {
  const t = useT()
  const [candidates, setCandidates] = useState<ReviewCandidate[]>([])
  const [groups, setGroups] = useState<Array<z.infer<typeof DuplicateGroupSchema>>>([])
  const [filters, setFilters] = useState<ResultFilters>(defaultFilters)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [activeId, setActiveId] = useState<string>()
  const [importOpen, setImportOpen] = useState(false)
  const [error, setError] = useState<string>()

  const load = useCallback(async () => {
    if (!taskId) return
    try {
      const result = await bridge.results.list({ taskId })
      setCandidates(result.candidates)
      setGroups(result.duplicateGroups)
      setError(undefined)
    } catch { setError(t('tray.readFailed')) }
  }, [bridge, taskId, t])

  useEffect(() => {
    if (!taskId) return
    const initial = window.setTimeout(() => void load(), 0)
    const timer = window.setInterval(() => void load(), expanded ? 2_500 : 1_000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(timer)
    }
  }, [taskId, expanded, load])

  useEffect(() => onExpandedChange(expanded), [expanded, onExpandedChange])
  const setExpanded = onExpandedChange

  const visible = useMemo(() => filterCandidates(candidates, filters), [candidates, filters])
  const metrics = useMemo(() => resultMetrics(candidates), [candidates])
  const availableRoles = useMemo(() => [...new Set(candidates.flatMap(({ candidate }) => candidate.companyRoles))], [candidates])
  const availableSources = useMemo(() => [...new Set(candidates.flatMap(({ candidate }) => candidate.sources.map(({ provider }) => provider)))], [candidates])
  const active = candidates.find(({ candidate }) => candidate.candidateId === activeId)
  const importCandidates = candidates.filter(({ candidate, duplicateState }) => selected.has(candidate.candidateId) && duplicateState === 'unique')

  const applyResult = (result: Awaited<ReturnType<AivoyaDesktopBridge['results']['list']>>) => {
    setCandidates(result.candidates); setGroups(result.duplicateGroups)
  }

  return <>
    <footer className="result-tray">
      <span>{t('tray.resultLabel')}</span><strong>{metrics.raw}</strong><small>{t('tray.candidateUnit')}</small>
      {metrics.emails > 0 && <small>{t('tray.withEmail', { n: metrics.emails })}</small>}
      {/* 导入统一走线索池（LeadPoolPage 的「导入 Aivoya」）。候选采集后自动汇入线索池，
          这里不再重复提供审核/导入入口。 */}
      <small className="tray-hint">{t('tray.pooled')}</small>
    </footer>
    {expanded && <section className="results-workbench" aria-label={t('tray.reviewLabel')}>
      <header className="results-header">
        <div><span className="eyebrow">LOCAL DISCOVERIES</span><h2>{t('tray.reviewLabel')}</h2><p>{t('tray.reviewDesc')}</p></div>
        <button className="close-results" aria-label={t('tray.close')} onClick={() => setExpanded(false)}><X /></button>
      </header>
      <div className="metric-grid">
        <Metric icon={Search} label={t('tray.metric.raw')} value={metrics.raw} />
        <Metric icon={Check} label={t('tray.metric.unique')} value={metrics.unique} />
        <Metric icon={Globe2} label={t('tray.metric.websites')} value={metrics.websites} />
        <Metric icon={Mail} label={t('tray.metric.emails')} value={metrics.emails} />
        <Metric icon={Phone} label={t('tray.metric.phones')} value={metrics.phones} />
      </div>
      <div className="results-filterbar">
        <Filter /><span>{t('tray.filter')}</span>
        <Toggle label={t('tray.hasEmail')} active={filters.hasEmail} onClick={() => setFilters((value) => ({ ...value, hasEmail: !value.hasEmail }))} />
        <Toggle label={t('tray.hasPhone')} active={filters.hasPhone} onClick={() => setFilters((value) => ({ ...value, hasPhone: !value.hasPhone }))} />
        <Toggle label={t('tray.hasWebsite')} active={filters.hasWebsite} onClick={() => setFilters((value) => ({ ...value, hasWebsite: !value.hasWebsite }))} />
        <select aria-label={t('tray.dupState')} value={filters.duplicate} onChange={(event) => setFilters((value) => ({ ...value, duplicate: event.target.value as ResultFilters['duplicate'] }))}>
          <option value="all">{t('tray.allStates')}</option><option value="unique">{t('tray.metric.unique')}</option><option value="possible_duplicate">{t('tray.dupPossible')}</option><option value="excluded">{t('tray.dupExcluded')}</option>
        </select>
        <select aria-label={t('tray.roleLabel')} value={filters.roles[0] ?? ''} onChange={(event) => setFilters((value) => ({
          ...value,
          roles: event.target.value ? [event.target.value as ResultFilters['roles'][number]] : [],
        }))}>
          <option value="">{t('tray.allRoles')}</option>{availableRoles.map((role) => <option key={role} value={role}>{roleLabel(role, t)}</option>)}
        </select>
        <select aria-label={t('tray.sourceLabel')} value={filters.sources[0] ?? ''} onChange={(event) => setFilters((value) => ({
          ...value,
          sources: event.target.value ? [event.target.value as ResultFilters['sources'][number]] : [],
        }))}>
          <option value="">{t('tray.allSources')}</option>{availableSources.map((source) => <option key={source} value={source}>{sourceLabel(source, t)}</option>)}
        </select>
        <label className="confidence-filter">{t('tray.confidence')}<strong>{Math.round(filters.minimumConfidence * 100)}%</strong><input type="range" min="0" max="90" step="10" value={filters.minimumConfidence * 100} onChange={(event) => setFilters((value) => ({ ...value, minimumConfidence: Number(event.target.value) / 100 }))} /></label>
        <span className="visible-count">{t('tray.visible', { n: visible.length, total: candidates.length })}</span>
      </div>
      {error && <p className="results-error">{error}</p>}
      <DuplicateResolver groups={groups} candidates={candidates} onResolve={async (candidateIds, survivorCandidateId, decision) => {
        if (!taskId) return
        applyResult(await bridge.results.resolveDuplicate({ taskId, candidateIds, survivorCandidateId, decision }))
      }} />
      <div className={`results-body ${active ? 'with-drawer' : ''}`}>
        <CandidateTable candidates={visible} selected={selected} activeId={activeId} onOpen={(item) => setActiveId(item.candidate.candidateId)} onSelect={(id) => setSelected((values) => toggle(values, id))} onSelectAll={() => {
          const all = visible.every(({ candidate }) => selected.has(candidate.candidateId))
          setSelected((values) => {
            const next = new Set(values)
            for (const { candidate } of visible) {
              if (all) next.delete(candidate.candidateId)
              else next.add(candidate.candidateId)
            }
            return next
          })
        }} />
        <EvidenceDrawer item={active} onClose={() => setActiveId(undefined)} onEdit={async (field, value) => {
          if (!taskId || !activeId) return
          applyResult(await bridge.results.edit({ taskId, candidateId: activeId, field, value }))
        }} />
      </div>
      <footer className="results-actions"><span><Building2 />{t('tray.selected')}<strong>{importCandidates.length}</strong>{t('tray.selectedUnit')}</span><button className="primary" disabled={importCandidates.length === 0} onClick={() => setImportOpen(true)}><UploadCloud />{t('tray.previewImport')}</button></footer>
      {importOpen && <ImportDialog bridge={bridge} candidates={importCandidates} onClose={() => setImportOpen(false)} />}
    </section>}
  </>
}

function Metric({ icon: Icon, label, value }: { readonly icon: typeof Search; readonly label: string; readonly value: number }) { return <article><Icon /><div><strong>{value}</strong><span>{label}</span></div></article> }
function Toggle({ label, active, onClick }: { readonly label: string; readonly active: boolean; readonly onClick: () => void }) { return <button className={active ? 'active' : ''} aria-pressed={active} onClick={onClick}>{label}</button> }
function toggle(values: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(values)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}
const ROLE_KEYS = ['buyer', 'distributor', 'brand_owner', 'manufacturer', 'service_provider', 'possible_end_user'] as const
function roleLabel(value: string, t: Translate): string {
  return (ROLE_KEYS as readonly string[]).includes(value) ? t(`role.${value}` as MessageKey) : value
}
const SOURCE_KEYS = ['google_search', 'google_maps', 'google_lens', 'bing_search', 'bing_maps', 'bing_visual_search', 'official_website', 'user_edit'] as const
function sourceLabel(value: string, t: Translate): string {
  return (SOURCE_KEYS as readonly string[]).includes(value) ? t(`source.${value}` as MessageKey) : value
}
