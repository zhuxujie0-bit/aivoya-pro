import { useState } from 'react'
import { Linkedin, Search, Unplug } from 'lucide-react'
import { ChannelNotConnectedError, searchLinkedInLeads, type LinkedInLeadDraft } from './api.js'
import './linkedin.css'

const TARGET_OPTIONS = [20, 50, 100] as const

// 领英获客页：本轮只提供壳——搜索表单、空态和接口桩，真实数据等待主进程接入 linkedin-sidecar。
export function LinkedInPage() {
  const [keyword, setKeyword] = useState('')
  const [title, setTitle] = useState('')
  const [location, setLocation] = useState('')
  const [targetCount, setTargetCount] = useState<number>(50)
  const [leads, setLeads] = useState<readonly LinkedInLeadDraft[]>([])
  const [searched, setSearched] = useState(false)
  const [notice, setNotice] = useState<string>()

  async function handleSearch() {
    setNotice(undefined)
    try {
      setLeads(await searchLinkedInLeads({ keyword: keyword.trim(), title: title.trim() || undefined, location: location.trim() || undefined, limit: targetCount }))
    } catch (error) {
      setSearched(true)
      setNotice(error instanceof ChannelNotConnectedError
        ? '领英服务尚未接入，桌面端后续版本将连接本地领英助手（sidecar）'
        : '搜索失败，请稍后重试')
    }
  }

  return <section className="li-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">LINKEDIN</span>
        <h1>领英获客</h1>
        <p className="li-sub">按关键词、职位、地区搜索领英上的潜在客户</p>
      </div>
      <span className="li-status"><i />未连接</span>
    </header>
    <div className="li-body">
      <section className="li-form-card" aria-label="搜索条件">
        <label className="li-field">
          关键词
          <input className="li-input" value={keyword} onChange={(event) => setKeyword(event.target.value)}
            placeholder="采购经理、CEO、sourcing manager…" />
        </label>
        <div className="li-field-row">
          <label className="li-field">
            职位筛选（可选）
            <input className="li-input" value={title} onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：Purchasing Manager" />
          </label>
          <label className="li-field">
            国家 / 地区（可选）
            <input className="li-input" value={location} onChange={(event) => setLocation(event.target.value)}
              placeholder="例如：Germany 或 DE" />
          </label>
        </div>
        <div className="li-field">
          目标数量
          <div className="li-seg" role="group" aria-label="目标数量">
            {TARGET_OPTIONS.map((count) => <button key={count} type="button"
              className={targetCount === count ? 'active' : undefined}
              aria-pressed={targetCount === count}
              onClick={() => setTargetCount(count)}>{count}</button>)}
          </div>
        </div>
        <button type="button" className="li-search-btn" disabled={!keyword.trim()} onClick={() => void handleSearch()}>
          <Search size={15} /> 开始搜索
        </button>
      </section>
      <section className="li-results-card" aria-label="搜索结果">
        {notice && <div className="li-notice" role="status"><Unplug size={14} />{notice}</div>}
        <table className="li-table">
          <thead>
            <tr><th>姓名</th><th>职位</th><th>公司</th><th>地区</th><th>邮箱</th><th>操作</th></tr>
          </thead>
          <tbody>
            {leads.map((lead, index) => <tr key={`${lead.name}-${index}`}>
              <td><strong>{lead.name}</strong></td>
              <td>{lead.title}</td>
              <td>{lead.company}</td>
              <td>{lead.location}</td>
              <td>{lead.email ?? <small className="li-missing">—</small>}</td>
              <td><button type="button" className="li-import-btn" disabled title="接入后可用">汇入线索池</button></td>
            </tr>)}
          </tbody>
        </table>
        {leads.length === 0 && !searched && <div className="li-empty">
          <span className="li-empty-icon"><Linkedin size={28} /></span>
          <p>输入关键词，搜索领英上的潜在客户</p>
          <small>接入本地领英助手后，将支持关键词 / 职位 / 地区组合搜索，结果可一键汇入线索池。</small>
        </div>}
        {leads.length === 0 && searched && <div className="li-empty li-empty-compact">
          <p>暂无搜索结果</p>
        </div>}
      </section>
    </div>
  </section>
}
