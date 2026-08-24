import { GitMerge, X } from 'lucide-react'
import type { DuplicateGroupSchema } from '../../../shared/ipc.js'
import type { ReviewCandidate } from './results-filter.js'
import type { z } from 'zod'

export function DuplicateResolver({
  groups,
  candidates,
  onResolve,
}: {
  readonly groups: readonly z.infer<typeof DuplicateGroupSchema>[]
  readonly candidates: readonly ReviewCandidate[]
  readonly onResolve: (candidateIds: string[], survivorCandidateId: string, decision: 'merge' | 'keep_both' | 'exclude') => Promise<void>
}) {
  const unresolved = groups.filter(({ decision }) => decision === 'possible_duplicate')
  if (unresolved.length === 0) return null
  return <section className="duplicate-resolver">
    <header><GitMerge /><div><strong>{unresolved.length} 组疑似重复</strong><span>模糊名称只提示，不会自动合并</span></div></header>
    {unresolved.map((group) => {
      const members = group.candidateIds.flatMap((id) => candidates.filter(({ candidate }) => candidate.candidateId === id))
      const survivor = members[0]?.candidate.candidateId
      if (!survivor) return null
      return <article key={group.id}>
        <div>{members.map(({ candidate }) => <span key={candidate.candidateId}>{candidate.displayName}<small>{candidate.primaryDomain ?? '无官网'}</small></span>)}</div>
        <button onClick={() => void onResolve(group.candidateIds, survivor, 'merge')}><GitMerge />合并为第一家</button>
        <button onClick={() => void onResolve(group.candidateIds, survivor, 'keep_both')}>保留两家</button>
        <button className="danger" onClick={() => void onResolve(group.candidateIds, survivor, 'exclude')}><X />排除其余</button>
      </article>
    })}
  </section>
}
