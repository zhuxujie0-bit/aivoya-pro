import { useEffect, useMemo, useState } from 'react'
import {
  Building2, CalendarDays, ChevronDown, Copy, Download, ExternalLink, Facebook, Globe2, Instagram, Link2,
  Linkedin, Mail, MessageCircle, Phone, Search, Share2, UploadCloud, X, Youtube, MapPin,} from 'lucide-react'
import type { z } from 'zod'
import type { AivoyaDesktopBridge, LeadPoolBatchSchema, LeadPoolRowSchema } from '../../../shared/ipc.js'
import { isCompleteLead } from '../../../shared/ipc.js'
import { CandidateAvatar } from './CandidateAvatar.js'
import { ImportDialog } from './ImportDialog.js'
import type { ReviewCandidate } from './results-filter.js'
import './lead-pool.css'
import { useT } from '../../i18n/use-locale.js'
import type { MessageKey } from '../../i18n/messages.zh.js'
import { addressParts, mapsSearchUrl } from './lead-address.js'

type LeadPoolRow = z.infer<typeof LeadPoolRowSchema>
type LeadPoolBatch = z.infer<typeof LeadPoolBatchSchema>

// 批次下拉与「来源采集」列的显示文案：搜索词 + 采集时间。
function batchText(batch: LeadPoolBatch): string {
  const when = batch.collectedAt.slice(5, 16).replace('T', ' ')
  return `${batch.label} · ${when}`
}

const providerLabels: Record<string, string> = {
  google_search: 'lp.src.google_search', google_maps: 'lp.src.google_maps', google_lens: 'lp.src.google_lens',
  bing_search: 'lp.src.bing_search', bing_maps: 'lp.src.bing_maps', bing_visual_search: 'lp.src.bing_visual_search',
  official_website: 'lp.src.official_website', user_edit: 'lp.src.user_edit',
}

// 企业头像底色循环：取自设计原型的 FAV_COLORS 调色板。
const favColors = ['#2e7d4f', '#c47f2a', '#3a6ea5', '#8a5a2b', '#4a7a5c', '#a05a3c', '#5c6e46', '#7a6a3a'] as const

// 社媒 kind 的展示名，用于详情抽屉的社媒按钮。
const socialLabels: Record<string, string> = {
  linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram',
  youtube: 'YouTube', whatsapp: 'WhatsApp', x: 'X',
}

// 线索池：跨任务汇总所有采集到的企业联系方式，支持筛选和 CSV 导出。
export function LeadPoolPage({ bridge, onNewSearch, focusTaskId }: {
  readonly bridge: AivoyaDesktopBridge
  readonly onNewSearch?: () => void
  /** 刚跑完的那次采集：从采集页进来时把批次筛选直接定位到它，用户不用自己找。 */
  readonly focusTaskId?: string
}) {
  const t = useT()
  const [rows, setRows] = useState<readonly LeadPoolRow[]>([])
  const [batches, setBatches] = useState<readonly LeadPoolBatch[]>([])
  // 采集批次筛选：undefined = 用户还没选过，此时跟随 focusTaskId 停在刚跑完那次；
  // '' = 用户明确选了「全部批次」。分开表示才能让「自动定位」和「用户的选择」互不覆盖，
  // 也就不需要在 effect 里 setState。
  const [batchId, setBatchId] = useState<string | undefined>(undefined)
  // 线索池就是第一道清洗：没有邮箱的线索发不了开发信，默认不显示、不导出、不导入。
  // 此前是「邮箱或电话」，但只有电话的线索进不了邮件触达流程，摆在列表里只是噪音。
  // 关掉这个开关仍然能看到全部——富化瞬时失败（官网暂不可达）的企业下次还能补上。
  // 线索池只收有邮箱的线索（主进程 poolView 已保证），因此不再需要「仅看有邮箱」开关；
  // 「仅四要素齐全」筛选也一并去掉。完整度改为只读展示：齐全的行打「齐全」标、卡片给出条数。
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [exportState, setExportState] = useState<string>()
  const [activeId, setActiveId] = useState<string>()
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [importCandidates, setImportCandidates] = useState<readonly ReviewCandidate[]>()
  const [importError, setImportError] = useState<string>()

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const result = await bridge.leadsPool.list()
        if (cancelled) return
        setRows(result.rows)
        setBatches(result.batches)
        // 轮询刷新后：已选 id 中仍可导入（存在且未汇入）的保留，其余剔除。
        const importable = new Set(result.rows.filter((row) => !row.imported).map((row) => row.candidateId))
        setSelectedIds((prev) => {
          const next = new Set([...prev].filter((id) => importable.has(id)))
          return next.size === prev.size ? prev : next
        })
      } catch { /* 下一轮自动恢复 */ }
    }
    void load()
    const timer = window.setInterval(() => void load(), 5_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [bridge])

  const batchById = useMemo(() => new Map(batches.map((batch) => [batch.taskId, batch])), [batches])
  // 从采集页带着「刚跑完的那次」进来时自动定位过去，但只在那一批确实有线索时——
  // 否则刚点完开始就切进来会看到一个空池，像是线索没了。用户一旦自己选过就以他为准。
  const activeBatchId = batchId ?? (focusTaskId && batchById.has(focusTaskId) ? focusTaskId : '')
  // 筛到某个批次后，统计口径和导出/导入范围都跟着走，否则页头写「共 337 条」
  // 而表里只有 12 条，用户没法判断自己到底在操作哪一批。
  const scoped = useMemo(
    () => activeBatchId ? rows.filter((row) => row.taskId === activeBatchId) : rows,
    [rows, activeBatchId],
  )

  // 批次以外的筛选条件。单独拎出来是为了让批次下拉里的数量也能套用同一套口径——
  // 此前下拉写的是批次的全部候选数（131），而「仅看有邮箱」打开后表里只有 28 条，
  // 两个数字对不上，用户没法预判选中某一批会看到多少。
  const matchesFilters = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return (row: LeadPoolRow): boolean => {
      if (source && !row.providers.includes(source)) return false
      if (needle) {
        const haystack = `${row.displayName} ${row.primaryDomain ?? ''} ${row.emails.join(' ')}`.toLowerCase()
        if (!haystack.includes(needle)) return false
      }
      return true
    }
  }, [query, source])

  const filtered = useMemo(() => scoped.filter(matchesFilters), [scoped, matchesFilters])

  // 下拉里每一批显示「切过去之后真正会看到的条数」，跟表格和页头始终一致。
  const batchCounts = useMemo(() => {
    const counts = new Map<string, number>()
    let all = 0
    for (const row of rows) {
      if (!matchesFilters(row)) continue
      all += 1
      counts.set(row.taskId, (counts.get(row.taskId) ?? 0) + 1)
    }
    return { counts, all }
  }, [rows, matchesFilters])

  const today = new Date().toDateString()
  // 线索池已只含有邮箱的线索（主进程保证），这里的口径就是全部可见候选。
  const completeCount = scoped.filter((row) => isCompleteLead(row)).length
  const stats = {
    total: scoped.length,
    mailable: scoped.length,
    // 还没汇入线上客户库的——这才是「还欠多少活」。
    pendingImport: scoped.filter((row) => !row.imported).length,
    newToday: scoped.filter((row) => new Date(row.updatedAt).toDateString() === today).length,
    imported: scoped.filter((row) => row.imported).length,
    withSocial: scoped.filter((row) => row.socials.length > 0).length,
  }
  // 「最近一次采集是什么时候」——用户看今日新增时最想跟着知道的下一件事。
  const lastCollectedAt = batches[0]?.collectedAt.slice(5, 16).replace('T', ' ')
  const availableSources = useMemo(() => [...new Set(scoped.flatMap((row) => row.providers))], [scoped])
  const active = scoped.find((row) => row.candidateId === activeId)
  const activeIndex = active ? filtered.findIndex((row) => row.candidateId === active.candidateId) : -1

  // 表头全选只作用于当前筛选可见且未导入的行；已汇入行不可再选入导入。
  const selectableIds = filtered.filter((row) => !row.imported).map((row) => row.candidateId)
  const exportableCount = scoped.length
  const importableIds = filtered.filter((row) => !row.imported).map((row) => row.candidateId)
  const allVisibleChecked = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id))
  const someVisibleChecked = !allVisibleChecked && selectableIds.some((id) => selectedIds.has(id))

  function toggleSelect(id: string, on: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (on) next.add(id); else next.delete(id)
      return next
    })
  }

  function toggleAll(on: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const id of selectableIds) { if (on) next.add(id); else next.delete(id) }
      return next
    })
  }

  async function exportPool(format: 'excel' | 'csv') {
    setExportState(undefined)
    try {
      // 导出跟随批次筛选：筛了「本次」再导出，导出的就该是那一批。池子已只含有邮箱的线索，
      // 直接整批导出即可（emailOnly 传 false，避免重复过滤）。
      const input = { emailOnly: false, ...(activeBatchId ? { taskId: activeBatchId } : {}) }
      const result = format === 'excel'
        ? await bridge.leadsPool.exportExcel(input)
        : await bridge.leadsPool.exportCsv(input)
      if (!result.saved) { setExportState(t('lp.exportCancelled')); return }
      setExportState(t('lp.exported', { n: result.rowCount ?? 0, path: result.path ?? '' }))
    } catch (cause) {
      setExportState(t('lp.exportFailed', { reason: cause instanceof Error ? cause.message.slice(0, 80) : t('lp.retry') }))
    }
  }

  // 按给定 candidateId 集合导入：页头按当前筛选、批量条按勾选项、抽屉按单家复用同一逻辑。
  async function openImportFor(ids: ReadonlySet<string>, emptyMessage: string) {
    setImportError(undefined)
    // 防御：已汇入的候选即使被传入也剔除，保证只有未导入线索进入导入流程。
    const importedIds = new Set(scoped.filter((row) => row.imported).map((row) => row.candidateId))
    try {
      const { candidates } = await bridge.leadsPool.candidates(activeBatchId ? { taskId: activeBatchId } : {})
      const selected = candidates
        .filter((stored) => ids.has(stored.candidate.candidateId) && !importedIds.has(stored.candidate.candidateId))
        .map((stored) => ({ ...stored, duplicateState: 'unique' as const }))
      if (selected.length === 0) {
        setImportError(emptyMessage)
        return
      }
      setImportCandidates(selected)
    } catch (cause) {
      // 别再吞掉真实原因：这里曾经把「合并后 contacts 超过契约上限」显示成
      // 笼统的「读取线索失败」，完全没法排查。
      const detail = cause instanceof Error ? cause.message.slice(0, 160) : ''
      setImportError(detail ? t('lp.readFailed', { detail }) : t('lp.readFailedPlain'))
    }
  }

  return <section className="lead-pool">
    <div className="lp-pad">
      <header className="lp-head">
        <div>
          <h1>{t('lp.title')}</h1>
          <p className="lp-sub">{t('lp.total', { n: filtered.length })}</p>
        </div>
        <div className="lp-actions">
          <button type="button" className="lp-btn lp-btn-ghost" onClick={() => void exportPool('excel')} disabled={exportableCount === 0}>
            <Download size={15} /> {t('lp.exportExcel')}
          </button>
          <button type="button" className="lp-btn lp-btn-ghost" onClick={() => void exportPool('csv')} disabled={exportableCount === 0}>
            <Download size={15} /> {t('lp.exportCsv')}
          </button>
          <button type="button" className="lp-btn lp-btn-primary" disabled={selectableIds.length === 0}
            onClick={() => void openImportFor(new Set(importableIds), t('lp.noImportable'))}>
            <UploadCloud size={15} /> {t('lp.importAivoya', { n: importableIds.length })}
          </button>
        </div>
      </header>
      <div className="lp-stat-grid">
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><Mail size={16} /></span>
          <strong className="lp-sc-num">{stats.mailable}</strong>
          <span className="lp-sc-label">{t('lp.stat.mailable')}</span>
          <span className="lp-sc-sub">{t('lp.stat.completeSub', { n: completeCount })}</span>
        </article>
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><UploadCloud size={16} /></span>
          <strong className="lp-sc-num">{stats.pendingImport}</strong>
          <span className="lp-sc-label">{t('lp.stat.pending')}</span>
          <span className="lp-sc-sub">{t('lp.stat.pendingSub', { n: stats.imported })}</span>
        </article>
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><CalendarDays size={16} /></span>
          <strong className="lp-sc-num">{stats.newToday}</strong>
          <span className="lp-sc-label">{t('lp.stat.today')}</span>
          <span className="lp-sc-sub">{lastCollectedAt ? t('lp.stat.lastCollected', { when: lastCollectedAt }) : t('lp.stat.never')}</span>
        </article>
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><Share2 size={16} /></span>
          <strong className="lp-sc-num">{stats.withSocial}</strong>
          <span className="lp-sc-label">{t('lp.stat.multichannel')}</span>
          <span className="lp-sc-sub">{t('lp.stat.multichannelSub')}</span>
        </article>
      </div>
      <div className="lp-filter-row">
        <label className="lp-filter-search"><Search size={14} />
          <input aria-label={t('lp.searchLabel')} placeholder={t('lp.searchPlaceholder')} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {/* 采集批次：默认「全部」保持原有习惯；从采集页进来时由 focusTaskId 定位到刚跑完那次。 */}
        <label className="lp-filter-batch">
          <select aria-label={t('lp.batchFilter')} value={activeBatchId} onChange={(event) => setBatchId(event.target.value)}>
            <option value="">{t('lp.allBatches', { n: batchCounts.all })}</option>
            {batches.map((batch) => (
              <option key={batch.taskId} value={batch.taskId}>
                {batchText(batch)}（{batchCounts.counts.get(batch.taskId) ?? 0}）
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </label>
        <label className="lp-filter-source">
          <select aria-label={t('lp.sourceFilter')} value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="">{t('lp.allSources')}</option>
            {availableSources.map((provider) => <option key={provider} value={provider}>{providerLabels[provider] ? t(providerLabels[provider] as MessageKey) : provider}</option>)}
          </select>
          <ChevronDown size={12} />
        </label>
        <span className="lp-filter-count"><b>{filtered.length}</b> {t('lp.countLine')}</span>
        {activeBatchId && <button type="button" className="lp-filter-chip on" onClick={() => setBatchId('')}>
          <X size={12} /> {t('lp.exitBatch')}
        </button>}
      </div>
      {exportState && <p className="pool-export-state">{exportState}</p>}
      <div className="lp-table-card">
        <table className="lp-table" aria-label={t('lp.tableLabel')}>
          <thead>
            <tr>
              <th className="lp-check-col">
                <input type="checkbox" className="lp-row-check" aria-label={t('lp.selectAll')}
                  checked={allVisibleChecked}
                  ref={(input) => { if (input) input.indeterminate = someVisibleChecked }}
                  onChange={(event) => toggleAll(event.target.checked)} />
              </th>
              <th style={{ width: '24%' }}>{t('lp.col.company')}</th><th style={{ width: '12%' }}>{t('lp.col.website')}</th><th style={{ width: '19%' }}>{t('lp.col.email')}</th>
              <th style={{ width: '12%' }}>{t('lp.col.phone')}</th><th style={{ width: '8%' }}>{t('lp.col.social')}</th><th style={{ width: '10%' }}>{t('lp.col.source')}</th>
              <th>{t('lp.col.batch')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row, index) => <tr key={row.candidateId}
              className={activeId === row.candidateId ? 'selected' : undefined}
              onClick={() => setActiveId(row.candidateId)}>
              <td className="lp-check-col" onClick={(event) => event.stopPropagation()}>
                <input type="checkbox" className="lp-row-check" aria-label={t('lp.select', { name: row.displayName.split('\n')[0] ?? '' })}
                  checked={selectedIds.has(row.candidateId)}
                  disabled={row.imported}
                  onChange={(event) => toggleSelect(row.candidateId, event.target.checked)} />
              </td>
              <td><div className="lp-co-cell">
                <CandidateAvatar
                  candidateId={row.candidateId}
                  displayName={row.displayName}
                  className="lp-co-fav"
                  fallbackColor={favColors[index % favColors.length]!}
                />
                <span className="lp-co-text">
                  <strong className="lp-co-name">{row.displayName.split('\n')[0]}{row.imported && <em className="lp-imported-tag">{t('lp.importedTag')}</em>}{isCompleteLead(row) && <em className="lp-complete-tag" title={t('lp.completeHint')}>{t('lp.completeTag')}</em>}</strong>
                  {row.description && <small className="lp-co-desc">{row.description}</small>}
                  {row.address && <small className="lp-co-desc">{row.address.replace(/\s+/g, ' ').slice(0, 60)}</small>}
                </span>
              </div></td>
              <td>{row.primaryDomain
                ? <a className="lp-domain" href={row.websiteUrl} onClick={(event) => event.preventDefault()} title={row.websiteUrl}>{row.primaryDomain}</a>
                : <small className="lp-missing">{t('lp.missing')}</small>}</td>
              <td>{row.emails.length > 0
                ? <span className="lp-contact" title={row.emails.join('\n')}><Mail size={13} /> {row.emails[0]}{row.emails.length > 1 ? <span className="lp-cell-more">+{row.emails.length - 1}</span> : null}</span>
                : <small className="lp-missing">{t('lp.noEmail')}</small>}</td>
              <td>{row.phones.length > 0
                ? <span className="lp-contact" title={row.phones.join('\n')}><Phone size={13} /> {row.phones[0]}{row.phones.length > 1 ? <span className="lp-cell-more">+{row.phones.length - 1}</span> : null}</span>
                : <small className="lp-missing">{t('lp.noPhone')}</small>}</td>
              <td>{row.socials.length > 0
                ? <span className="lp-contact" title={row.socials.map(({ kind, value }) => `${kind}: ${value}`).join('\n')}><Share2 size={13} /> {t('lp.socialCount', { n: row.socials.length })}</span>
                : <small className="lp-missing">—</small>}</td>
              <td><span className="lp-source-tags">{row.providers.filter((provider) => provider !== 'official_website').map((provider) => (
                <em key={provider}>{providerLabels[provider] ? t(providerLabels[provider] as MessageKey) : provider}</em>
              ))}</span></td>
              {/* 来源采集：点一下就把整个池筛到那一批，比在下拉里翻更快。 */}
              <td onClick={(event) => { event.stopPropagation(); setBatchId(row.taskId) }}>
                {batchById.has(row.taskId)
                  ? <button type="button" className="lp-batch-tag" title={t('lp.onlyThisBatch')}>{batchText(batchById.get(row.taskId)!)}</button>
                  : <small className="lp-missing">—</small>}
              </td>
            </tr>)}
          </tbody>
        </table>
        {filtered.length === 0 && <div className="live-empty pool-empty">
          <span className="live-empty-radar"><Building2 size={22} /></span>
          <p>{rows.length === 0 ? t('lp.emptyNever') : t('lp.emptyFiltered')}</p>
          {rows.length === 0 && onNewSearch && <button type="button" className="pool-empty-cta" onClick={onNewSearch}><Search size={14} /> {t('lp.goFind')}</button>}
        </div>}
      </div>
    </div>
    {selectedIds.size > 0 && <div className="lp-batch-bar" role="toolbar" aria-label={t('lp.bulkLabel')}>
      <span className="lp-bb-count">{t('lp.selectedCount')}<b>{selectedIds.size}</b>{t('lp.selectedUnit')}</span>
      <button type="button" className="lp-bb-btn"
        onClick={() => void openImportFor(selectedIds, t('lp.noImportableSelected'))}>
        <UploadCloud size={13} /> {t('lp.importAivoyaShort')}
      </button>
      <button type="button" className="lp-bb-btn" onClick={() => setSelectedIds(new Set())}>
        <X size={13} /> {t('lp.clearSelection')}
      </button>
    </div>}
    {active && <PoolDetailDrawer key={active.candidateId} row={active}
      favColor={favColors[Math.max(activeIndex, 0) % favColors.length]}
      onClose={() => setActiveId(undefined)}
      onImport={() => void openImportFor(new Set([active.candidateId]), t('lp.notImportable'))} />}
    {importError && <p className="pool-export-state" role="alert">{importError}</p>}
    {importCandidates && <ImportDialog bridge={bridge} candidates={importCandidates} onClose={() => setImportCandidates(undefined)} />}
  </section>
}

// 客户详情抽屉：深绿头部 + 快捷操作 + 卡片式正文，展示该企业的全部联系方式、社媒和来源页面。


function PoolDetailDrawer({ row, favColor, onClose, onImport }: {
  readonly row: LeadPoolRow
  readonly favColor: string
  readonly onClose: () => void
  readonly onImport: () => void
}) {
  const t = useT()
  const [copiedMain, setCopiedMain] = useState(false)
  const name = row.displayName.split('\n')[0]
  const mainEmail = row.emails[0]

  function copyMainEmail() {
    if (!mainEmail) return
    void navigator.clipboard.writeText(mainEmail).catch(() => undefined)
    setCopiedMain(true)
    window.setTimeout(() => setCopiedMain(false), 1_500)
  }

  return <aside className="pool-drawer" aria-label={t('lp.drawerLabel')}>
    <header className="lp-d-head">
      <div className="lp-dh-top">
        <CandidateAvatar
          candidateId={row.candidateId}
          displayName={row.displayName}
          className="lp-dh-fav"
          fallbackColor={favColor}
        />
        <div className="lp-dh-id">
          <h3>{name}</h3>
          {row.primaryDomain && <a className="lp-dh-domain" href={row.websiteUrl} target="_blank" rel="noreferrer">{row.primaryDomain}</a>}
        </div>
        <button type="button" className="lp-dh-close" aria-label={t('lp.closeDetails')} onClick={onClose}><X size={14} /></button>
      </div>
      {row.providers.length > 0 && <div className="lp-dh-chips">
        {row.providers.map((provider) => <span key={provider} className="lp-dh-chip">{providerLabels[provider] ? t(providerLabels[provider] as MessageKey) : provider}</span>)}
      </div>}
    </header>
    <div className="lp-d-actions">
      <button type="button" className={`lp-d-act primary${copiedMain ? ' copied' : ''}`} disabled={!mainEmail} onClick={copyMainEmail}>
        <Mail size={14} /> {copiedMain ? t('lp.copied') : t('lp.copyMainEmail')}
      </button>
      <button type="button" className="lp-d-act" disabled={!row.websiteUrl}
        onClick={() => { if (row.websiteUrl) window.open(row.websiteUrl, '_blank') }}>
        <ExternalLink size={14} /> {t('lp.openSite')}
      </button>
      <button type="button" className="lp-d-act" onClick={onImport}>
        <UploadCloud size={14} /> {t('lp.importOne')}
      </button>
    </div>
    <div className="lp-d-body">
      <div className="lp-d-card lp-d-stats">
        <div className="lp-d-stat"><Mail size={15} /><span className="num">{row.emails.length}</span><span className="lb">{t('lp.d.emails')}</span></div>
        <div className="lp-d-stat"><Phone size={15} /><span className="num">{row.phones.length}</span><span className="lb">{t('lp.d.phones')}</span></div>
        <div className="lp-d-stat"><Share2 size={15} /><span className="num">{row.socials.length}</span><span className="lb">{t('lp.d.socials')}</span></div>
        <div className="lp-d-stat"><Link2 size={15} /><span className="num">{row.sources.length}</span><span className="lb">{t('lp.d.sources')}</span></div>
      </div>
      {row.description && <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">{t('lp.d.company')}</span></div>
        <p>{row.description}</p>
      </div>}
      {addressParts(row).length > 0 && <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">{t('lp.d.address')}</span></div>
        {/* 从大到小列出来：国家 → 省/州 → 城市 → 街道。此前只有一行街道文本，
            用户看不出是哪个国家的商家，也没法核对采集范围有没有跑偏。
            只显示真正采到的层级，缺的不占位——留空比编一个更有用。 */}
        <ul className="lp-d-addr">
          {addressParts(row).map(({ labelKey, value }) => <li key={labelKey}>
            <span className="lp-d-addr-k">{t(labelKey)}</span>
            <span className="lp-d-addr-v">{value}</span>
          </li>)}
        </ul>
        <a className="lp-d-addr-map" href={mapsSearchUrl(row)} target="_blank" rel="noreferrer">
          <MapPin size={13} /> {t('lp.d.openMaps')}
        </a>
      </div>}
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">{t('lp.d.emailsN', { n: row.emails.length })}</span></div>
        <ContactRows values={row.emails} />
      </div>
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">{t('lp.d.phonesN', { n: row.phones.length })}</span></div>
        <ContactRows values={row.phones} />
      </div>
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">{t('lp.d.socialsN', { n: row.socials.length })}</span></div>
        {row.socials.length === 0 ? <div className="lp-d-empty">{t('lp.d.notCollected')}</div> : <div className="lp-d-social-row">
          {row.socials.map(({ kind, value }) => (
            <a key={`${kind}:${value}`} className="lp-d-social-btn" href={value} target="_blank" rel="noreferrer"
              title={`${kind}：${socialHandle(value)}`} aria-label={`${kind}：${socialHandle(value)}`}>
              <SocialGlyph kind={kind} />
              <span>{socialLabels[kind] ?? kind}</span>
            </a>
          ))}
        </div>}
      </div>
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">{t('lp.d.sourcesN', { n: row.sources.length })}</span></div>
        {row.sources.length === 0 ? <div className="lp-d-empty">{t('lp.d.notCollected')}</div> : row.sources.map((source) => (
          <div key={source.sourceUrl} className="lp-d-src">
            <em className="lp-d-src-tag">{providerLabels[source.provider] ?? source.provider}</em>
            <a className="lp-d-src-link" href={source.sourceUrl} target="_blank" rel="noreferrer" title={source.sourceUrl}>
              <span>{source.pageTitle || hostOf(source.sourceUrl)}</span><ExternalLink size={11} />
            </a>
          </div>
        ))}
      </div>
      <footer className="lp-d-foot">{t('lp.d.updatedAt', { when: new Date(row.updatedAt).toLocaleString() })}</footer>
    </div>
  </aside>
}

// 邮箱 / 电话列表：第一条为主联系方式（带「主」标签），每行右侧带复制按钮。
function ContactRows({ values }: { readonly values: readonly string[] }) {
  const t = useT()
  if (values.length === 0) return <div className="lp-d-empty">{t('lp.d.notCollected')}</div>
  const [primary, ...rest] = values
  return <>
    <div className="lp-d-main">
      <span className="lp-main-tag">{t('lp.d.primary')}</span>
      <span className="lp-d-val">{primary}</span>
      <CopyValueButton value={primary} />
    </div>
    {rest.map((value) => (
      <div key={value} className="lp-d-row">
        <span className="lp-d-val">{value}</span>
        <CopyValueButton value={value} />
      </div>
    ))}
  </>
}

function CopyValueButton({ value }: { readonly value: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return <button type="button" className={`lp-d-copy${copied ? ' done' : ''}`}
    onClick={() => {
      void navigator.clipboard.writeText(value).catch(() => undefined)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_500)
    }}>
    <Copy size={11} /> {copied ? t('lp.copied') : t('lp.copy')}
  </button>
}

// 社媒链接在详情里以图标 + 平台名呈现，
// 完整链接保留在 href 和 title 里（悬停可见，点击可开）。
const socialGlyphs: Readonly<Record<string, typeof Globe2>> = {
  linkedin: Linkedin, facebook: Facebook, instagram: Instagram,
  youtube: Youtube, whatsapp: MessageCircle, x: Share2,
}

function SocialGlyph({ kind }: { readonly kind: string }) {
  const Glyph = socialGlyphs[kind] ?? Globe2
  return <Glyph size={16} aria-hidden="true" />
}

// 从社媒 URL 里取出账号标识：/company/keats-manufacturing-co- → keats-manufacturing-co-
function socialHandle(value: string): string {
  try {
    const url = new URL(value)
    const segments = url.pathname.split('/').filter(Boolean)
    const handle = segments.at(-1) ?? url.hostname
    return decodeURIComponent(handle).replace(/^@/u, '')
  } catch {
    return value
  }
}

function hostOf(value: string): string {
  try { return new URL(value).hostname.replace(/^www\./u, '') } catch { return value }
}
