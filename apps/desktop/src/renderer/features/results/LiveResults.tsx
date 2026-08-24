import { Globe2, Mail, Phone, Share2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import type { ReviewCandidate } from './results-filter.js'

const socialKinds = ['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'tiktok', 'pinterest', 'xing']

// 采集过程中的实时结果面板：每 2 秒轮询本地库，候选一落地就能看到联系方式逐项补齐。
export function LiveResults({
  bridge,
  taskId,
  onReview,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly taskId?: string
  readonly onReview: () => void
}) {
  const [candidates, setCandidates] = useState<readonly ReviewCandidate[]>([])
  const [taskRunning, setTaskRunning] = useState(true)

  useEffect(() => {
    if (!taskId) return
    let cancelled = false
    const load = async () => {
      try {
        const [result, tasks] = await Promise.all([
          bridge.results.list({ taskId }),
          bridge.tasks.list() as Promise<Array<{ id: string; status: string }>>,
        ])
        if (cancelled) return
        setCandidates(result.candidates)
        const task = tasks.find(({ id }) => id === taskId)
        if (task) setTaskRunning(task.status === 'running' || task.status === 'queued')
      } catch { /* 轮询失败下一轮自动恢复 */ }
    }
    void load()
    const timer = window.setInterval(() => void load(), 2_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [bridge, taskId])

  const count = (predicate: (item: ReviewCandidate) => boolean) => candidates.filter(predicate).length
  const withWebsite = count(({ candidate }) => Boolean(candidate.primaryDomain))
  const withEmail = count(({ candidate }) => candidate.contacts.some(({ kind }) => kind === 'email'))
  const withPhone = count(({ candidate }) => candidate.contacts.some(({ kind }) => kind === 'phone'))
  const withSocial = count(({ candidate }) => candidate.contacts.some(({ kind }) => (socialKinds as readonly string[]).includes(kind)))

  return <aside className="live-results" aria-label="实时采集结果">
    <div className="live-stats">
      <span className="stat-chip"><strong>{candidates.length}</strong> 企业</span>
      <span className="stat-chip"><Globe2 size={12} /> {withWebsite}</span>
      <span className="stat-chip"><Mail size={12} /> {withEmail}</span>
      <span className="stat-chip"><Phone size={12} /> {withPhone}</span>
      <span className="stat-chip"><Share2 size={12} /> {withSocial}</span>
    </div>
    <div className="live-results-list">
      {candidates.length === 0 && <p className="live-empty">发现的客户会实时出现在这里</p>}
      {candidates.map((item) => <LiveRow key={item.candidate.candidateId} item={item} running={taskRunning} />)}
    </div>
    <button type="button" className="live-review-button" disabled={candidates.length === 0} onClick={onReview}>
      审核全部结果
    </button>
  </aside>
}

function LiveRow({ item, running }: { readonly item: ReviewCandidate; readonly running: boolean }) {
  const { candidate } = item
  const emails = candidate.contacts.filter(({ kind }) => kind === 'email')
  const phones = candidate.contacts.filter(({ kind }) => kind === 'phone')
  const socials = candidate.contacts.filter(({ kind }) => (socialKinds as readonly string[]).includes(kind))
  const enriching = running && !candidate.sources[0]?.metadata?.websiteEnrichment
  const distanceKm = candidate.sources[0]?.metadata?.distanceKm
  return <article className="live-row">
    <div className="live-row-name">
      <strong>{candidate.displayName}</strong>
      {enriching && <span className="live-row-pending">抓取中</span>}
    </div>
    <span className="live-row-domain">
      {candidate.primaryDomain ?? '未识别官网'}
      {typeof distanceKm === 'number' && ` · 距中心 ${Math.round(distanceKm)} km`}
    </span>
    <div className="live-row-contacts">
      {emails.length > 0
        ? <span title={emails.map(({ value }) => value).join('\n')}><Mail size={12} /> {emails[0]!.value}{emails.length > 1 ? ` +${emails.length - 1}` : ''}</span>
        : <span className="missing"><Mail size={12} /> 无邮箱</span>}
      {phones.length > 0
        ? <span title={phones.map(({ value }) => value).join('\n')}><Phone size={12} /> {phones[0]!.value}{phones.length > 1 ? ` +${phones.length - 1}` : ''}</span>
        : <span className="missing"><Phone size={12} /> 无电话</span>}
      {socials.length > 0 && <span title={socials.map(({ value }) => value).join('\n')}><Share2 size={12} /> {socials.length} 个社媒</span>}
    </div>
  </article>
}
