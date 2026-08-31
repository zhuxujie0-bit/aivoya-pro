import { useEffect, useMemo, useState } from 'react'
import {
  Building2, CalendarDays, ChevronDown, Copy, Download, ExternalLink, Facebook, Globe2, Instagram, Link2,
  Linkedin, Mail, MessageCircle, Phone, Search, Share2, UploadCloud, X, Youtube,
} from 'lucide-react'
import type { z } from 'zod'
import type { AivoyaDesktopBridge, LeadPoolRowSchema } from '../../../shared/ipc.js'
import { ImportDialog } from './ImportDialog.js'
import type { ReviewCandidate } from './results-filter.js'
import './lead-pool.css'

type LeadPoolRow = z.infer<typeof LeadPoolRowSchema>

const providerLabels: Record<string, string> = {
  google_search: '搜索', google_maps: '地图', google_lens: '以图搜图',
  bing_search: 'Bing', bing_maps: 'Bing 地图', bing_visual_search: 'Bing 识图',
  official_website: '官网', user_edit: '编辑',
}

// 企业头像底色循环：取自设计原型的 FAV_COLORS 调色板。
const favColors = ['#2e7d4f', '#c47f2a', '#3a6ea5', '#8a5a2b', '#4a7a5c', '#a05a3c', '#5c6e46', '#7a6a3a'] as const

// 社媒 kind 的展示名，用于详情抽屉的社媒按钮。
const socialLabels: Record<string, string> = {
  linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram',
  youtube: 'YouTube', whatsapp: 'WhatsApp', x: 'X',
}

// 线索池：跨任务汇总所有采集到的企业联系方式，支持筛选和 CSV 导出。
export function LeadPoolPage({ bridge, onNewSearch }: { readonly bridge: AivoyaDesktopBridge; readonly onNewSearch?: () => void }) {
  const [rows, setRows] = useState<readonly LeadPoolRow[]>([])
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [onlyEmail, setOnlyEmail] = useState(false)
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

  const filtered = useMemo(() => rows.filter((row) => {
    if (onlyEmail && row.emails.length === 0) return false
    if (source && !row.providers.includes(source)) return false
    if (query.trim()) {
      const haystack = `${row.displayName} ${row.primaryDomain ?? ''} ${row.emails.join(' ')}`.toLowerCase()
      if (!haystack.includes(query.trim().toLowerCase())) return false
    }
    return true
  }), [rows, query, source, onlyEmail])

  const today = new Date().toDateString()
  const withEmail = rows.filter((row) => row.emails.length > 0).length
  const stats = {
    total: rows.length,
    newToday: rows.filter((row) => new Date(row.updatedAt).toDateString() === today).length,
    withEmail,
    emailCoverage: rows.length === 0 ? 0 : Math.round(withEmail / rows.length * 100),
    withPhone: rows.filter((row) => row.phones.length > 0).length,
  }
  const availableSources = useMemo(() => [...new Set(rows.flatMap((row) => row.providers))], [rows])
  const active = rows.find((row) => row.candidateId === activeId)
  const activeIndex = active ? filtered.findIndex((row) => row.candidateId === active.candidateId) : -1

  // 表头全选只作用于当前筛选可见且未导入的行；已汇入行不可再选入导入。
  const visibleIds = filtered.map((row) => row.candidateId)
  const selectableIds = filtered.filter((row) => !row.imported).map((row) => row.candidateId)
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

  async function exportCsv() {
    setExportState(undefined)
    try {
      const result = await bridge.leadsPool.exportCsv()
      setExportState(result.saved ? `已导出：${result.path}` : '已取消导出')
    } catch {
      setExportState('导出失败，请重试')
    }
  }

  // 按给定 candidateId 集合导入：页头按当前筛选、批量条按勾选项、抽屉按单家复用同一逻辑。
  async function openImportFor(ids: ReadonlySet<string>, emptyMessage: string) {
    setImportError(undefined)
    // 防御：已汇入的候选即使被传入也剔除，保证只有未导入线索进入导入流程。
    const importedIds = new Set(rows.filter((row) => row.imported).map((row) => row.candidateId))
    try {
      const { candidates } = await bridge.leadsPool.candidates()
      const selected = candidates
        .filter((stored) => ids.has(stored.candidate.candidateId) && !importedIds.has(stored.candidate.candidateId))
        .map((stored) => ({ ...stored, duplicateState: 'unique' as const }))
      if (selected.length === 0) {
        setImportError(emptyMessage)
        return
      }
      setImportCandidates(selected)
    } catch {
      setImportError('读取线索失败，请重试')
    }
  }

  return <section className="lead-pool">
    <div className="lp-pad">
      <header className="lp-head">
        <div>
          <h1>线索池</h1>
          <p className="lp-sub">共 <span className="lp-num">{stats.total}</span> 条线索 · 邮箱覆盖 {stats.emailCoverage}%</p>
        </div>
        <div className="lp-actions">
          <button type="button" className="lp-btn lp-btn-ghost" onClick={() => void exportCsv()} disabled={rows.length === 0}>
            <Download size={15} /> 导出 CSV
          </button>
          <button type="button" className="lp-btn lp-btn-primary" disabled={selectableIds.length === 0}
            onClick={() => void openImportFor(new Set(visibleIds), '当前筛选下没有可导入的线索')}>
            <UploadCloud size={15} /> 导入 Aivoya（{selectableIds.length}）
          </button>
        </div>
      </header>
      <div className="lp-stat-grid">
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><Building2 size={16} /></span>
          <strong className="lp-sc-num">{stats.total}</strong>
          <span className="lp-sc-label">总线索</span>
          <span className="lp-sc-sub">本地 + 已汇入合计</span>
        </article>
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><CalendarDays size={16} /></span>
          <strong className="lp-sc-num">{stats.newToday}</strong>
          <span className="lp-sc-label">今日新增</span>
          <span className="lp-sc-sub">启动采集后自动更新</span>
        </article>
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><Mail size={16} /></span>
          <strong className="lp-sc-num">{stats.emailCoverage}<small>%</small></strong>
          <span className="lp-sc-label">邮箱覆盖</span>
          <span className="lp-sc-sub">{stats.withEmail} 条含至少 1 个邮箱</span>
        </article>
        <article className="lp-stat-card">
          <span className="lp-sc-ic"><Phone size={16} /></span>
          <strong className="lp-sc-num">{stats.withPhone}</strong>
          <span className="lp-sc-label">有电话</span>
          <span className="lp-sc-sub">含官网公开电话</span>
        </article>
      </div>
      <div className="lp-filter-row">
        <label className="lp-filter-search"><Search size={14} />
          <input aria-label="搜索线索" placeholder="搜索企业名 / 域名 / 邮箱…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="lp-filter-source">
          <select aria-label="来源筛选" value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="">全部来源</option>
            {availableSources.map((provider) => <option key={provider} value={provider}>{providerLabels[provider] ?? provider}</option>)}
          </select>
          <ChevronDown size={12} />
        </label>
        <button type="button" className={`lp-filter-chip ${onlyEmail ? 'on' : ''}`} aria-pressed={onlyEmail} onClick={() => setOnlyEmail((value) => !value)}>
          仅看有邮箱
        </button>
        <span className="lp-filter-count">显示 <b>{filtered.length}/{rows.length}</b></span>
      </div>
      {exportState && <p className="pool-export-state">{exportState}</p>}
      <div className="lp-table-card">
        <table className="lp-table" aria-label="线索列表">
          <thead>
            <tr>
              <th className="lp-check-col">
                <input type="checkbox" className="lp-row-check" aria-label="全选当前筛选结果"
                  checked={allVisibleChecked}
                  ref={(input) => { if (input) input.indeterminate = someVisibleChecked }}
                  onChange={(event) => toggleAll(event.target.checked)} />
              </th>
              <th style={{ width: '27%' }}>企业</th><th style={{ width: '13%' }}>官网</th><th style={{ width: '21%' }}>邮箱</th>
              <th style={{ width: '13%' }}>电话</th><th style={{ width: '10%' }}>社媒</th><th>来源</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row, index) => <tr key={row.candidateId}
              className={activeId === row.candidateId ? 'selected' : undefined}
              onClick={() => setActiveId(row.candidateId)}>
              <td className="lp-check-col" onClick={(event) => event.stopPropagation()}>
                <input type="checkbox" className="lp-row-check" aria-label={`选择 ${row.displayName.split('\n')[0]}`}
                  checked={selectedIds.has(row.candidateId)}
                  disabled={row.imported}
                  onChange={(event) => toggleSelect(row.candidateId, event.target.checked)} />
              </td>
              <td><div className="lp-co-cell">
                <span className="lp-co-fav" style={{ background: favColors[index % favColors.length] }}>
                  {row.displayName.trim().charAt(0).toUpperCase() || '·'}
                </span>
                <span className="lp-co-text">
                  <strong className="lp-co-name">{row.displayName.split('\n')[0]}{row.imported && <em className="lp-imported-tag">已汇入</em>}</strong>
                  {row.description && <small className="lp-co-desc">{row.description}</small>}
                  {row.address && <small className="lp-co-desc">{row.address.replace(/\s+/g, ' ').slice(0, 60)}</small>}
                </span>
              </div></td>
              <td>{row.primaryDomain
                ? <a className="lp-domain" href={row.websiteUrl} onClick={(event) => event.preventDefault()} title={row.websiteUrl}>{row.primaryDomain}</a>
                : <small className="lp-missing">未识别</small>}</td>
              <td>{row.emails.length > 0
                ? <span className="lp-contact" title={row.emails.join('\n')}><Mail size={13} /> {row.emails[0]}{row.emails.length > 1 ? <span className="lp-cell-more">+{row.emails.length - 1}</span> : null}</span>
                : <small className="lp-missing">无邮箱</small>}</td>
              <td>{row.phones.length > 0
                ? <span className="lp-contact" title={row.phones.join('\n')}><Phone size={13} /> {row.phones[0]}{row.phones.length > 1 ? <span className="lp-cell-more">+{row.phones.length - 1}</span> : null}</span>
                : <small className="lp-missing">无电话</small>}</td>
              <td>{row.socials.length > 0
                ? <span className="lp-contact" title={row.socials.map(({ kind, value }) => `${kind}: ${value}`).join('\n')}><Share2 size={13} /> {row.socials.length} 个</span>
                : <small className="lp-missing">—</small>}</td>
              <td><span className="lp-source-tags">{row.providers.filter((provider) => provider !== 'official_website').map((provider) => (
                <em key={provider}>{providerLabels[provider] ?? provider}</em>
              ))}</span></td>
            </tr>)}
          </tbody>
        </table>
        {filtered.length === 0 && <div className="live-empty pool-empty">
          <span className="live-empty-radar"><Building2 size={22} /></span>
          <p>{rows.length === 0 ? '还没有采集到线索，先去发起一次采集' : '没有符合筛选条件的线索'}</p>
          {rows.length === 0 && onNewSearch && <button type="button" className="pool-empty-cta" onClick={onNewSearch}><Search size={14} /> 去找客户</button>}
        </div>}
      </div>
    </div>
    {selectedIds.size > 0 && <div className="lp-batch-bar" role="toolbar" aria-label="批量操作">
      <span className="lp-bb-count">已选 <b>{selectedIds.size}</b> 项</span>
      <button type="button" className="lp-bb-btn"
        onClick={() => void openImportFor(selectedIds, '选中的线索暂不可导入')}>
        <UploadCloud size={13} /> 导入 Aivoya
      </button>
      <button type="button" className="lp-bb-btn" onClick={() => setSelectedIds(new Set())}>
        <X size={13} /> 取消选择
      </button>
    </div>}
    {active && <PoolDetailDrawer key={active.candidateId} row={active}
      favColor={favColors[Math.max(activeIndex, 0) % favColors.length]}
      onClose={() => setActiveId(undefined)}
      onImport={() => void openImportFor(new Set([active.candidateId]), '该线索暂不可导入')} />}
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
  const [copiedMain, setCopiedMain] = useState(false)
  const name = row.displayName.split('\n')[0]
  const mainEmail = row.emails[0]

  function copyMainEmail() {
    if (!mainEmail) return
    void navigator.clipboard.writeText(mainEmail).catch(() => undefined)
    setCopiedMain(true)
    window.setTimeout(() => setCopiedMain(false), 1_500)
  }

  return <aside className="pool-drawer" aria-label="客户详情">
    <header className="lp-d-head">
      <div className="lp-dh-top">
        <span className="lp-dh-fav" style={{ background: favColor }}>
          {name.trim().charAt(0).toUpperCase() || '·'}
        </span>
        <div className="lp-dh-id">
          <h3>{name}</h3>
          {row.primaryDomain && <a className="lp-dh-domain" href={row.websiteUrl} target="_blank" rel="noreferrer">{row.primaryDomain}</a>}
        </div>
        <button type="button" className="lp-dh-close" aria-label="关闭详情" onClick={onClose}><X size={14} /></button>
      </div>
      {row.providers.length > 0 && <div className="lp-dh-chips">
        {row.providers.map((provider) => <span key={provider} className="lp-dh-chip">{providerLabels[provider] ?? provider}</span>)}
      </div>}
    </header>
    <div className="lp-d-actions">
      <button type="button" className={`lp-d-act primary${copiedMain ? ' copied' : ''}`} disabled={!mainEmail} onClick={copyMainEmail}>
        <Mail size={14} /> {copiedMain ? '已复制' : '复制主邮箱'}
      </button>
      <button type="button" className="lp-d-act" disabled={!row.websiteUrl}
        onClick={() => { if (row.websiteUrl) window.open(row.websiteUrl, '_blank') }}>
        <ExternalLink size={14} /> 打开官网
      </button>
      <button type="button" className="lp-d-act" onClick={onImport}>
        <UploadCloud size={14} /> 汇入 Aivoya
      </button>
    </div>
    <div className="lp-d-body">
      <div className="lp-d-card lp-d-stats">
        <div className="lp-d-stat"><Mail size={15} /><span className="num">{row.emails.length}</span><span className="lb">邮箱</span></div>
        <div className="lp-d-stat"><Phone size={15} /><span className="num">{row.phones.length}</span><span className="lb">电话</span></div>
        <div className="lp-d-stat"><Share2 size={15} /><span className="num">{row.socials.length}</span><span className="lb">社媒</span></div>
        <div className="lp-d-stat"><Link2 size={15} /><span className="num">{row.sources.length}</span><span className="lb">来源</span></div>
      </div>
      {row.description && <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">公司信息</span></div>
        <p>{row.description}</p>
      </div>}
      {row.address && <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">地址</span></div>
        <p>{row.address.replace(/\s+/g, ' ')}</p>
      </div>}
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">邮箱（{row.emails.length}）</span></div>
        <ContactRows values={row.emails} />
      </div>
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">电话（{row.phones.length}）</span></div>
        <ContactRows values={row.phones} />
      </div>
      <div className="lp-d-card">
        <div className="lp-d-card-head"><span className="lp-d-sec-title">社媒账号（{row.socials.length}）</span></div>
        {row.socials.length === 0 ? <div className="lp-d-empty">未采集到</div> : <div className="lp-d-social-row">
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
        <div className="lp-d-card-head"><span className="lp-d-sec-title">来源页面（{row.sources.length}）</span></div>
        {row.sources.length === 0 ? <div className="lp-d-empty">未采集到</div> : row.sources.map((source) => (
          <div key={source.sourceUrl} className="lp-d-src">
            <em className="lp-d-src-tag">{providerLabels[source.provider] ?? source.provider}</em>
            <a className="lp-d-src-link" href={source.sourceUrl} target="_blank" rel="noreferrer" title={source.sourceUrl}>
              <span>{source.pageTitle || hostOf(source.sourceUrl)}</span><ExternalLink size={11} />
            </a>
          </div>
        ))}
      </div>
      <footer className="lp-d-foot">更新于 {new Date(row.updatedAt).toLocaleString()}</footer>
    </div>
  </aside>
}

// 邮箱 / 电话列表：第一条为主联系方式（带「主」标签），每行右侧带复制按钮。
function ContactRows({ values }: { readonly values: readonly string[] }) {
  if (values.length === 0) return <div className="lp-d-empty">未采集到</div>
  const [primary, ...rest] = values
  return <>
    <div className="lp-d-main">
      <span className="lp-main-tag">主</span>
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
  const [copied, setCopied] = useState(false)
  return <button type="button" className={`lp-d-copy${copied ? ' done' : ''}`}
    onClick={() => {
      void navigator.clipboard.writeText(value).catch(() => undefined)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_500)
    }}>
    <Copy size={11} /> {copied ? '已复制' : '复制'}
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
