import { useEffect, useMemo, useState } from 'react'
import {
  Building2, CalendarDays, Download, ExternalLink, Facebook, Globe2, Instagram, Linkedin,
  Mail, MessageCircle, Phone, Search, Share2, UploadCloud, Youtube,
} from 'lucide-react'
import type { z } from 'zod'
import type { AivoyaDesktopBridge, LeadPoolRowSchema } from '../../../shared/ipc.js'
import { ImportDialog } from './ImportDialog.js'
import type { ReviewCandidate } from './results-filter.js'

type LeadPoolRow = z.infer<typeof LeadPoolRowSchema>

const providerLabels: Record<string, string> = {
  google_search: '搜索', google_maps: '地图', google_lens: '以图搜图',
  bing_search: 'Bing', bing_maps: 'Bing 地图', bing_visual_search: 'Bing 识图',
  official_website: '官网', user_edit: '编辑',
}

// 线索池：跨任务汇总所有采集到的企业联系方式，支持筛选和 CSV 导出。
export function LeadPoolPage({ bridge, onNewSearch }: { readonly bridge: AivoyaDesktopBridge; readonly onNewSearch?: () => void }) {
  const [rows, setRows] = useState<readonly LeadPoolRow[]>([])
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [onlyEmail, setOnlyEmail] = useState(false)
  const [exportState, setExportState] = useState<string>()
  const [activeId, setActiveId] = useState<string>()
  const [importCandidates, setImportCandidates] = useState<readonly ReviewCandidate[]>()
  const [importError, setImportError] = useState<string>()

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const result = await bridge.leadsPool.list()
        if (!cancelled) setRows(result.rows)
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
  const stats = {
    total: rows.length,
    newToday: rows.filter((row) => new Date(row.updatedAt).toDateString() === today).length,
    emailCoverage: rows.length === 0 ? 0 : Math.round(rows.filter((row) => row.emails.length > 0).length / rows.length * 100),
    withPhone: rows.filter((row) => row.phones.length > 0).length,
  }
  const availableSources = useMemo(() => [...new Set(rows.flatMap((row) => row.providers))], [rows])
  const active = rows.find((row) => row.candidateId === activeId)

  async function exportCsv() {
    setExportState(undefined)
    try {
      const result = await bridge.leadsPool.exportCsv()
      setExportState(result.saved ? `已导出：${result.path}` : '已取消导出')
    } catch {
      setExportState('导出失败，请重试')
    }
  }

  // 按当前筛选结果导入：只导入列表里看得见的这些企业。
  async function openImport() {
    setImportError(undefined)
    try {
      const visibleIds = new Set(filtered.map((row) => row.candidateId))
      const { candidates } = await bridge.leadsPool.candidates()
      const selected = candidates
        .filter((stored) => visibleIds.has(stored.candidate.candidateId))
        .map((stored) => ({ ...stored, duplicateState: 'unique' as const }))
      if (selected.length === 0) {
        setImportError('当前筛选下没有可导入的线索')
        return
      }
      setImportCandidates(selected)
    } catch {
      setImportError('读取线索失败，请重试')
    }
  }

  return <section className="lead-pool">
    <header className="panel-header">
      <div><span className="eyebrow">LEAD POOL</span><h1>线索池</h1></div>
      <div className="pool-actions">
        <button type="button" className="pool-export" onClick={() => void exportCsv()} disabled={rows.length === 0}>
          <Download size={15} /> 导出 CSV
        </button>
        <button type="button" className="pool-export" onClick={() => void openImport()} disabled={filtered.length === 0}>
          <UploadCloud size={15} /> 导入 Aivoya（{filtered.length}）
        </button>
      </div>
    </header>
    <div className="pool-metrics">
      <article><Building2 size={16} /><div><strong>{stats.total}</strong><span>总线索</span></div></article>
      <article><CalendarDays size={16} /><div><strong>{stats.newToday}</strong><span>今日新增</span></div></article>
      <article><Mail size={16} /><div><strong>{stats.emailCoverage}%</strong><span>邮箱覆盖</span></div></article>
      <article><Phone size={16} /><div><strong>{stats.withPhone}</strong><span>有电话</span></div></article>
    </div>
    <div className="pool-filterbar">
      <label className="pool-search"><Search size={14} />
        <input aria-label="搜索线索" placeholder="搜索企业名 / 域名 / 邮箱…" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <select aria-label="来源筛选" value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">全部来源</option>
        {availableSources.map((provider) => <option key={provider} value={provider}>{providerLabels[provider] ?? provider}</option>)}
      </select>
      <button type="button" className={`pool-toggle ${onlyEmail ? 'active' : ''}`} aria-pressed={onlyEmail} onClick={() => setOnlyEmail((value) => !value)}>
        仅看有邮箱
      </button>
      <span className="visible-count">显示 {filtered.length}/{rows.length}</span>
    </div>
    {exportState && <p className="pool-export-state">{exportState}</p>}
    <div className="pool-table" role="table" aria-label="线索列表">
      <div className="pool-row pool-head" role="row">
        <span>企业</span><span>官网</span><span>邮箱</span><span>电话</span><span>社媒</span><span>来源</span>
      </div>
      {filtered.length === 0 && <div className="live-empty pool-empty">
        <span className="live-empty-radar"><Building2 size={22} /></span>
        <p>{rows.length === 0 ? '还没有采集到线索，先去发起一次采集' : '没有符合筛选条件的线索'}</p>
        {rows.length === 0 && onNewSearch && <button type="button" className="pool-empty-cta" onClick={onNewSearch}><Search size={14} /> 去找客户</button>}
      </div>}
      {filtered.map((row) => <div className={`pool-row clickable ${activeId === row.candidateId ? 'active' : ''}`} role="row" key={row.candidateId}
        onClick={() => setActiveId(row.candidateId)}>
        <span className="pool-name"><strong>{row.displayName.split('\n')[0]}</strong>
          {row.description && <small className="pool-summary">{row.description}</small>}
          {row.address && <small>{row.address.replace(/\s+/g, ' ').slice(0, 60)}</small>}
        </span>
        <span>{row.primaryDomain
          ? <a className="pool-domain" href={row.websiteUrl} onClick={(event) => event.preventDefault()} title={row.websiteUrl}>{row.primaryDomain}</a>
          : <small className="missing">未识别</small>}</span>
        <span>{row.emails.length > 0
          ? <span className="pool-contact" title={row.emails.join('\n')}><Mail size={12} /> {row.emails[0]}{row.emails.length > 1 ? ` +${row.emails.length - 1}` : ''}</span>
          : <small className="missing">无邮箱</small>}</span>
        <span>{row.phones.length > 0
          ? <span className="pool-contact" title={row.phones.join('\n')}><Phone size={12} /> {row.phones[0]}{row.phones.length > 1 ? ` +${row.phones.length - 1}` : ''}</span>
          : <small className="missing">无电话</small>}</span>
        <span>{row.socials.length > 0
          ? <span className="pool-contact" title={row.socials.map(({ kind, value }) => `${kind}: ${value}`).join('\n')}><Share2 size={12} /> {row.socials.length} 个</span>
          : <small className="missing">—</small>}</span>
        <span className="pool-sources">{row.providers.filter((provider) => provider !== 'official_website').map((provider) => (
          <em key={provider}>{providerLabels[provider] ?? provider}</em>
        ))}</span>
      </div>)}
    </div>
    {active && <PoolDetailDrawer row={active} onClose={() => setActiveId(undefined)} />}
    {importError && <p className="pool-export-state" role="alert">{importError}</p>}
    {importCandidates && <ImportDialog bridge={bridge} candidates={importCandidates} onClose={() => setImportCandidates(undefined)} />}
  </section>
}

// 客户详情抽屉：展示该企业的全部联系方式、社媒和来源页面（可点击打开）。
function PoolDetailDrawer({ row, onClose }: { readonly row: LeadPoolRow; readonly onClose: () => void }) {
  return <aside className="pool-drawer" aria-label="客户详情">
    <header>
      <div>
        <strong>{row.displayName.split('\n')[0]}</strong>
        {row.primaryDomain && <a href={row.websiteUrl} target="_blank" rel="noreferrer">{row.primaryDomain}</a>}
      </div>
      <button type="button" aria-label="关闭详情" onClick={onClose}>×</button>
    </header>
    <div className="pool-drawer-body">
      {row.description && <section><h3>公司信息</h3><p>{row.description}</p></section>}
      {row.address && <section><h3>地址</h3><p>{row.address.replace(/\s+/g, ' ')}</p></section>}
      <section>
        <h3>邮箱（{row.emails.length}）</h3>
        {row.emails.length === 0 ? <p className="missing">未采集到</p> : row.emails.map((email) => (
          <p key={email}><a href={`mailto:${email}`}>{email}</a></p>
        ))}
      </section>
      <section>
        <h3>电话（{row.phones.length}）</h3>
        {row.phones.length === 0 ? <p className="missing">未采集到</p> : row.phones.map((phone) => (
          <p key={phone}><a href={`tel:${phone}`}>{phone}</a></p>
        ))}
      </section>
      <section>
        <h3>社媒账号（{row.socials.length}）</h3>
        {row.socials.length === 0 ? <p className="missing">未采集到</p> : <div className="social-icons">
          {row.socials.map(({ kind, value }) => (
            <a key={`${kind}:${value}`} className={`social-icon ${kind}`} href={value}
              target="_blank" rel="noreferrer" title={`${kind}：${socialHandle(value)}`}
              aria-label={`${kind}：${socialHandle(value)}`}>
              <SocialGlyph kind={kind} />
            </a>
          ))}
        </div>}
      </section>
      <section>
        <h3>来源页面（{row.sources.length}）</h3>
        {row.sources.map((source) => (
          <p key={source.sourceUrl} className="source-row">
            <em className="social-kind">{providerLabels[source.provider] ?? source.provider}</em>
            <a href={source.sourceUrl} target="_blank" rel="noreferrer" title={source.sourceUrl}>
              <span>{source.pageTitle || hostOf(source.sourceUrl)}</span><ExternalLink size={12} />
            </a>
          </p>
        ))}
      </section>
      <footer>更新于 {new Date(row.updatedAt).toLocaleString()}</footer>
    </div>
  </aside>
}


// 社媒链接在详情里直接铺整条 URL 又长又读不出信息。改为图标 + 账号名，
// 完整链接保留在 href 和 title 里（悬停可见，点击可开）。
const socialGlyphs: Readonly<Record<string, typeof Globe2>> = {
  linkedin: Linkedin, facebook: Facebook, instagram: Instagram,
  youtube: Youtube, whatsapp: MessageCircle, x: Share2,
}

function SocialGlyph({ kind }: { readonly kind: string }) {
  const Glyph = socialGlyphs[kind] ?? Globe2
  return <Glyph size={14} aria-hidden="true" />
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
