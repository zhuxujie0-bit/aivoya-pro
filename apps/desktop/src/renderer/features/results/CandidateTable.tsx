import { Check, ChevronDown, Mail, Phone, Search, ShieldAlert, Waypoints } from 'lucide-react'
import { useState } from 'react'
import type { ReviewCandidate } from './results-filter.js'

export function CandidateTable({
  candidates,
  selected,
  activeId,
  onSelect,
  onSelectAll,
  onOpen,
}: {
  readonly candidates: readonly ReviewCandidate[]
  readonly selected: ReadonlySet<string>
  readonly activeId?: string
  readonly onSelect: (id: string) => void
  readonly onSelectAll: () => void
  readonly onOpen: (candidate: ReviewCandidate) => void
}) {
  const allSelected = candidates.length > 0 && candidates.every(({ candidate }) => selected.has(candidate.candidateId))
  return <div className="candidate-table-wrap">
    <table className="candidate-table">
      <thead><tr>
        <th><input aria-label="选择全部可见企业" type="checkbox" checked={allSelected} onChange={onSelectAll} /></th>
        <th>企业</th><th>联系方式</th><th>来源</th><th>可信度</th><th>状态</th>
      </tr></thead>
      <tbody>{candidates.map((item) => <CandidateRow key={item.candidate.candidateId} {...{ item, selected, activeId, onSelect, onOpen }} />)}</tbody>
    </table>
  </div>
}

function CandidateRow({
  item, selected, activeId, onSelect, onOpen,
}: {
  readonly item: ReviewCandidate
  readonly selected: ReadonlySet<string>
  readonly activeId?: string
  readonly onSelect: (id: string) => void
  readonly onOpen: (candidate: ReviewCandidate) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const { candidate } = item
  const email = candidate.contacts.find(({ kind }) => kind === 'email')
  const phone = candidate.contacts.find(({ kind }) => kind === 'phone')
  const detailsId = `candidate-table-details-${candidate.candidateId}`
  return <>
    <tr className={activeId === candidate.candidateId ? 'active' : undefined}>
      <td><input aria-label={`选择 ${candidate.displayName}`} type="checkbox" checked={selected.has(candidate.candidateId)} disabled={item.duplicateState !== 'unique'} onChange={() => onSelect(candidate.candidateId)} /></td>
      <td><div className="candidate-name-cell">
        <button className="candidate-row-toggle" type="button" aria-expanded={expanded} aria-controls={detailsId} aria-label={`${expanded ? '折叠' : '展开'} ${candidate.displayName}`} onClick={() => setExpanded((value) => !value)}><ChevronDown /></button>
        <button className="candidate-name" onClick={() => onOpen(item)}><strong>{candidate.displayName}</strong><span>{candidate.primaryDomain ?? ([candidate.city, candidate.country].filter(Boolean).join(', ') || '暂未识别官网')}</span></button>
      </div></td>
      <td><div className="contact-badges"><span className={email ? 'found' : ''}><Mail />{email ? '邮箱' : '无邮箱'}</span><span className={phone ? 'found' : ''}><Phone />{phone ? '电话' : '无电话'}</span></div></td>
      <td><span className="source-count"><Search />{candidate.sources.length}</span></td>
      <td><span className="confidence"><i style={{ width: `${candidate.confidence * 100}%` }} />{Math.round(candidate.confidence * 100)}%</span></td>
      <td>{item.duplicateState === 'possible_duplicate' ? <span className="candidate-state warning"><Waypoints />疑似重复</span> : item.duplicateState === 'excluded' ? <span className="candidate-state excluded"><ShieldAlert />已排除</span> : <span className="candidate-state"><Check />可导入</span>}</td>
    </tr>
    {expanded && <tr id={detailsId} className="candidate-details-row"><td colSpan={6}>
      <div>官网：{candidate.websiteUrl ?? candidate.primaryDomain ?? '未识别'} · 地址：{candidate.address ?? '未识别'}</div>
      <div>邮箱：{candidate.contacts.filter(({ kind }) => kind === 'email').map(({ value }) => value).join('；') || '无'} · 电话：{candidate.contacts.filter(({ kind }) => kind === 'phone').map(({ value }) => value).join('；') || '无'}</div>
      <div>来源：{candidate.sources.map(({ provider, sourceUrl }) => `${provider} · ${sourceUrl}`).join('；')}</div>
    </td></tr>}
  </>
}
