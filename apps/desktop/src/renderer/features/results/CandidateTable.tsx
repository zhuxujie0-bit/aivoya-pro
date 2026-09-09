import { Check, ChevronDown, Mail, Phone, Search, ShieldAlert, Waypoints } from 'lucide-react'
import { useState } from 'react'
import type { ReviewCandidate } from './results-filter.js'
import { useT } from '../../i18n/use-locale.js'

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
  const t = useT()
  const allSelected = candidates.length > 0 && candidates.every(({ candidate }) => selected.has(candidate.candidateId))
  return <div className="candidate-table-wrap">
    <table className="candidate-table">
      <thead><tr>
        <th><input aria-label={t('ct.selectAll')} type="checkbox" checked={allSelected} onChange={onSelectAll} /></th>
        <th>{t('ct.company')}</th><th>{t('ct.contact')}</th><th>{t('ct.source')}</th><th>{t('ct.confidence')}</th><th>{t('ct.status')}</th>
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
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const { candidate } = item
  const email = candidate.contacts.find(({ kind }) => kind === 'email')
  const phone = candidate.contacts.find(({ kind }) => kind === 'phone')
  const detailsId = `candidate-table-details-${candidate.candidateId}`
  return <>
    <tr className={activeId === candidate.candidateId ? 'active' : undefined}>
      <td><input aria-label={t('ct.select', { name: candidate.displayName })} type="checkbox" checked={selected.has(candidate.candidateId)} disabled={item.duplicateState !== 'unique'} onChange={() => onSelect(candidate.candidateId)} /></td>
      <td><div className="candidate-name-cell">
        <button className="candidate-row-toggle" type="button" aria-expanded={expanded} aria-controls={detailsId} aria-label={`${expanded ? t('ct.collapse') : t('ct.expand')} ${candidate.displayName}`} onClick={() => setExpanded((value) => !value)}><ChevronDown /></button>
        <button className="candidate-name" onClick={() => onOpen(item)}><strong>{candidate.displayName}</strong><span>{candidate.primaryDomain ?? ([candidate.city, candidate.country].filter(Boolean).join(', ') || t('ct.noWebsite'))}</span></button>
      </div></td>
      <td><div className="contact-badges"><span className={email ? 'found' : ''}><Mail />{email ? t('ct.hasEmail') : t('ct.noEmail')}</span><span className={phone ? 'found' : ''}><Phone />{phone ? t('ct.hasPhone') : t('ct.noPhone')}</span></div></td>
      <td><span className="source-count"><Search />{candidate.sources.length}</span></td>
      <td><span className="confidence"><i style={{ width: `${candidate.confidence * 100}%` }} />{Math.round(candidate.confidence * 100)}%</span></td>
      <td>{item.duplicateState === 'possible_duplicate' ? <span className="candidate-state warning"><Waypoints />{t('ct.dupPossible')}</span> : item.duplicateState === 'excluded' ? <span className="candidate-state excluded"><ShieldAlert />{t('ct.excluded')}</span> : <span className="candidate-state"><Check />{t('ct.importable')}</span>}</td>
    </tr>
    {expanded && <tr id={detailsId} className="candidate-details-row"><td colSpan={6}>
      <div>{t('ct.website')}：{candidate.websiteUrl ?? candidate.primaryDomain ?? t('ct.unknown')} · {t('ct.address')}：{candidate.address ?? t('ct.unknown')}</div>
      <div>{t('ct.emailsLabel')}{candidate.contacts.filter(({ kind }) => kind === 'email').map(({ value }) => value).join('；') || '无'}{' · '}{t('ct.phonesLabel')}{candidate.contacts.filter(({ kind }) => kind === 'phone').map(({ value }) => value).join('；') || '无'}</div>
      <div>{t('ct.sources')}：{candidate.sources.map(({ provider, sourceUrl }) => `${provider} · ${sourceUrl}`).join('；')}</div>
    </td></tr>}
  </>
}
