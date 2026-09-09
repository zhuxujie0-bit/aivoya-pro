import { GitMerge, X } from 'lucide-react'
import type { DuplicateGroupSchema } from '../../../shared/ipc.js'
import type { ReviewCandidate } from './results-filter.js'
import type { z } from 'zod'
import { useT } from '../../i18n/use-locale.js'

export function DuplicateResolver({
  groups,
  candidates,
  onResolve,
}: {
  readonly groups: readonly z.infer<typeof DuplicateGroupSchema>[]
  readonly candidates: readonly ReviewCandidate[]
  readonly onResolve: (candidateIds: string[], survivorCandidateId: string, decision: 'merge' | 'keep_both' | 'exclude') => Promise<void>
}) {
  const t = useT()
  const unresolved = groups.filter(({ decision }) => decision === 'possible_duplicate')
  if (unresolved.length === 0) return null
  return <section className="duplicate-resolver">
    <header><GitMerge /><div><strong>{t('dr.groups', { n: unresolved.length })}</strong><span>{t('dr.hint')}</span></div></header>
    {unresolved.map((group) => {
      const members = group.candidateIds.flatMap((id) => candidates.filter(({ candidate }) => candidate.candidateId === id))
      const survivor = members[0]?.candidate.candidateId
      if (!survivor) return null
      return <article key={group.id}>
        <div>{members.map(({ candidate }) => <span key={candidate.candidateId}>{candidate.displayName}<small>{candidate.primaryDomain ?? t('dr.noSite')}</small></span>)}</div>
        <button onClick={() => void onResolve(group.candidateIds, survivor, 'merge')}><GitMerge />{t('dr.merge')}</button>
        <button onClick={() => void onResolve(group.candidateIds, survivor, 'keep_both')}>{t('dr.keepBoth')}</button>
        <button className="danger" onClick={() => void onResolve(group.candidateIds, survivor, 'exclude')}><X />{t('dr.excludeRest')}</button>
      </article>
    })}
  </section>
}
