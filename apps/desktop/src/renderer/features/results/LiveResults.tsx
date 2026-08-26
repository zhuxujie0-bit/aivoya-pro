import { CheckCircle2, Globe2, Mail, Phone, Radar, Share2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import type { ReviewCandidate } from './results-filter.js'

const socialKinds = ['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'tiktok', 'pinterest', 'xing']

// 采集过程中的实时结果面板：每 2 秒轮询本地库，候选一落地就能看到联系方式逐项补齐。
export function LiveResults({
  bridge,
  taskId,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly taskId?: string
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
  const finished = !taskRunning && candidates.length > 0

  return <aside className="live-results" aria-label="实时采集结果">
    <div className="live-stats">
      <span className="stat-chip total"><strong>{candidates.length}</strong> 企业</span>
      <span className="stat-chip" title="识别到官网"><Globe2 size={12} /> {withWebsite}</span>
      <span className="stat-chip" title="提取到邮箱"><Mail size={12} /> {withEmail}</span>
      <span className="stat-chip" title="提取到电话"><Phone size={12} /> {withPhone}</span>
      <span className="stat-chip" title="提取到社媒账号"><Share2 size={12} /> {withSocial}</span>
    </div>
    <div className="live-results-list">
      {candidates.length === 0 && <div className="live-empty">
        <span className="live-empty-radar"><Radar size={22} /></span>
        <p>{taskRunning ? '正在搜索，发现的客户会实时出现在这里' : '这次采集没有发现客户'}</p>
        {taskRunning && <small>命中官网后会逐条补齐邮箱、电话和社媒账号</small>}
      </div>}
      {candidates.map((item) => <LiveRow key={item.candidate.candidateId} item={item} running={taskRunning} />)}
    </div>
    {finished && <p className="live-complete">
      <CheckCircle2 size={14} /> 采集完成，共 {candidates.length} 家候选企业，已汇入左侧线索池
    </p>}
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
    <span className="live-avatar" aria-hidden="true">{candidate.displayName.trim().charAt(0) || '·'}</span>
    <div className="live-row-main">
      <div className="live-row-name">
        <strong>{candidate.displayName}</strong>
        {enriching && <span className="live-row-pending"><i />抓取中</span>}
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
    </div>
  </article>
}
