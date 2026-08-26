import { Building2, Check, Filter, Globe2, Mail, Phone, Search, UploadCloud, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AivoyaDesktopBridge, DuplicateGroupSchema } from '../../../shared/ipc.js'
import type { z } from 'zod'
import { CandidateTable } from './CandidateTable.js'
import { DuplicateResolver } from './DuplicateResolver.js'
import { EvidenceDrawer } from './EvidenceDrawer.js'
import { ImportDialog } from './ImportDialog.js'
import { filterCandidates, resultMetrics, type ResultFilters, type ReviewCandidate } from './results-filter.js'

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
    } catch { setError('暂时无法读取本地结果') }
  }, [bridge, taskId])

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
      <span>采集结果</span><strong>{metrics.raw}</strong><small>个候选企业</small>
      {metrics.emails > 0 && <small>· {metrics.emails} 家有邮箱</small>}
      {/* 导入统一走线索池（LeadPoolPage 的「导入 Aivoya」）。候选采集后自动汇入线索池，
          这里不再重复提供审核/导入入口。 */}
      <small className="tray-hint">已汇入线索池，可在线索池统一导入</small>
    </footer>
    {expanded && <section className="results-workbench" aria-label="采集结果审核">
      <header className="results-header">
        <div><span className="eyebrow">LOCAL DISCOVERIES</span><h2>采集结果审核</h2><p>每个字段都保留来源证据，确认后再导入 Aivoya。</p></div>
        <button className="close-results" aria-label="关闭结果审核" onClick={() => setExpanded(false)}><X /></button>
      </header>
      <div className="metric-grid">
        <Metric icon={Search} label="原始结果" value={metrics.raw} />
        <Metric icon={Check} label="唯一企业" value={metrics.unique} />
        <Metric icon={Globe2} label="识别官网" value={metrics.websites} />
        <Metric icon={Mail} label="提取邮箱" value={metrics.emails} />
        <Metric icon={Phone} label="提取电话" value={metrics.phones} />
      </div>
      <div className="results-filterbar">
        <Filter /><span>筛选</span>
        <Toggle label="有邮箱" active={filters.hasEmail} onClick={() => setFilters((value) => ({ ...value, hasEmail: !value.hasEmail }))} />
        <Toggle label="有电话" active={filters.hasPhone} onClick={() => setFilters((value) => ({ ...value, hasPhone: !value.hasPhone }))} />
        <Toggle label="有官网" active={filters.hasWebsite} onClick={() => setFilters((value) => ({ ...value, hasWebsite: !value.hasWebsite }))} />
        <select aria-label="重复状态" value={filters.duplicate} onChange={(event) => setFilters((value) => ({ ...value, duplicate: event.target.value as ResultFilters['duplicate'] }))}>
          <option value="all">全部状态</option><option value="unique">唯一企业</option><option value="possible_duplicate">疑似重复</option><option value="excluded">已排除</option>
        </select>
        <select aria-label="企业角色" value={filters.roles[0] ?? ''} onChange={(event) => setFilters((value) => ({
          ...value,
          roles: event.target.value ? [event.target.value as ResultFilters['roles'][number]] : [],
        }))}>
          <option value="">全部角色</option>{availableRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
        </select>
        <select aria-label="采集来源" value={filters.sources[0] ?? ''} onChange={(event) => setFilters((value) => ({
          ...value,
          sources: event.target.value ? [event.target.value as ResultFilters['sources'][number]] : [],
        }))}>
          <option value="">全部来源</option>{availableSources.map((source) => <option key={source} value={source}>{sourceLabel(source)}</option>)}
        </select>
        <label className="confidence-filter">可信度 ≥ <strong>{Math.round(filters.minimumConfidence * 100)}%</strong><input type="range" min="0" max="90" step="10" value={filters.minimumConfidence * 100} onChange={(event) => setFilters((value) => ({ ...value, minimumConfidence: Number(event.target.value) / 100 }))} /></label>
        <span className="visible-count">显示 {visible.length}/{candidates.length}</span>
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
      <footer className="results-actions"><span><Building2 />已选择 <strong>{importCandidates.length}</strong> 家</span><button className="primary" disabled={importCandidates.length === 0} onClick={() => setImportOpen(true)}><UploadCloud />预览导入 Aivoya</button></footer>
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
function roleLabel(value: string): string { return ({ buyer: '采购商', distributor: '经销商', brand_owner: '品牌方', manufacturer: '制造商', service_provider: '服务商', possible_end_user: '潜在终端用户' } as Record<string, string>)[value] ?? value }
function sourceLabel(value: string): string { return ({ google_search: 'Google 搜索', google_maps: 'Google 地图', google_lens: 'Google 识图', bing_search: 'Bing 搜索', bing_maps: 'Bing 地图', bing_visual_search: 'Bing 识图', official_website: '企业官网', user_edit: '人工编辑' } as Record<string, string>)[value] ?? value }
