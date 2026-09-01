import { ArrowLeft, Linkedin, Search } from 'lucide-react'
import { useState } from 'react'

import type { BoardState } from './board-state'
import { buildRecentRows } from './view-model'

const TARGET_OPTIONS = [20, 50, 100] as const

export function CollectionResults({
  state,
  onBack,
}: {
  readonly state: BoardState
  readonly onBack: () => void
}) {
  const [keyword, setKeyword] = useState('')
  const [title, setTitle] = useState('')
  const [location, setLocation] = useState('')
  const [targetCount, setTargetCount] = useState<number>(50)
  const rows = buildRecentRows(state.runtime.recentResults)

  return <section id="results" className="li-page" aria-labelledby="results-title">
    <header className="panel-header results-page-header">
      <div><span className="eyebrow">领英结果</span><h1 id="results-title">领英获客</h1><p className="li-sub">按关键词、职位、地区查看领英上的潜在客户</p></div>
      <div className="results-header-actions"><span className="li-status"><i />未连接</span><button type="button" className="back-button" onClick={onBack}><ArrowLeft size={15} />返回采集</button></div>
    </header>
    <div className="li-body">
      <section className="li-form-card" aria-label="搜索条件">
        <label className="li-field">关键词<input className="li-input" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="采购经理、CEO、sourcing manager…" /></label>
        <div className="li-field-row">
          <label className="li-field">职位筛选（可选）<input className="li-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：Purchasing Manager" /></label>
          <label className="li-field">国家 / 地区（可选）<input className="li-input" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="例如：Germany 或 DE" /></label>
        </div>
        <div className="li-field">目标数量<div className="li-seg" role="group" aria-label="目标数量">
          {TARGET_OPTIONS.map((count) => <button type="button" key={count} className={targetCount === count ? 'active' : undefined} aria-pressed={targetCount === count} onClick={() => setTargetCount(count)}>{count}</button>)}
        </div></div>
        <button type="button" className="li-search-btn" disabled aria-disabled="true"><Search size={15} />开始搜索</button>
      </section>
      <section className="li-results-card" aria-label="搜索结果">
        <table className="li-table">
          <thead><tr><th>姓名</th><th>职位</th><th>公司</th><th>地区</th><th>邮箱</th><th>操作</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.recordId}><td><strong>{row.name}</strong></td><td>{row.title}</td><td>{row.company}</td><td>—</td><td>—</td><td><button type="button" className="li-import-btn" disabled>汇入线索池</button></td></tr>)}</tbody>
        </table>
        {rows.length === 0 && <div className="li-empty"><span className="li-empty-icon"><Linkedin size={28} /></span><p>输入关键词，搜索领英上的潜在客户</p><small>接入本地领英助手后，将支持关键词 / 职位 / 地区组合搜索，结果可一键汇入线索池。</small></div>}
      </section>
    </div>
  </section>
}
