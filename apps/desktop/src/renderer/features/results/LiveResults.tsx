import { CheckCircle2, ChevronDown, Globe2, Mail, MapPin, PanelLeftClose, PanelLeftOpen, Phone, Radar, Share2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import type { ReviewCandidate } from './results-filter.js'
import { CandidateAvatar } from './CandidateAvatar.js'

const socialKinds = ['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'tiktok', 'pinterest', 'xing']
const terminalTaskStatuses = new Set(['completed', 'cancelled', 'failed'])

// 采集过程中的实时结果面板：每 2 秒轮询本地库，候选一落地就能看到联系方式逐项补齐。
export function LiveResults({
  bridge,
  taskId,
  collapsed = false,
  onCollapsedChange = () => undefined,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly taskId?: string
  readonly collapsed?: boolean
  readonly onCollapsedChange?: (collapsed: boolean) => void
}) {
  const [candidates, setCandidates] = useState<readonly ReviewCandidate[]>([])
  const [taskStatus, setTaskStatus] = useState('running')
  const contentId = useId()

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
        if (task) setTaskStatus(task.status)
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
  const taskQueued = taskStatus === 'queued'
  const taskRunning = !taskQueued && !terminalTaskStatuses.has(taskStatus)
  const finished = taskStatus === 'completed' && candidates.length > 0

  if (collapsed) return <aside className="live-results collapsed" aria-label="实时采集结果（已收起）">
    <span id={contentId} hidden />
    <button
      type="button"
      className="live-results-panel-toggle collapsed"
      aria-label="展开实时采集结果"
      aria-expanded="false"
      aria-controls={contentId}
      onClick={() => onCollapsedChange(false)}
    >
      <PanelLeftOpen aria-hidden="true" />
      <strong>{candidates.length}</strong>
      <small>企业</small>
    </button>
  </aside>

  return <aside className="live-results" aria-label="实时采集结果">
    <div id={contentId} className="live-results-content">
      <div className="live-stats">
        <span className="stat-chip total"><strong>{candidates.length}</strong> 企业</span>
        <span className="stat-chip" title="识别到官网"><Globe2 size={12} /> {withWebsite}</span>
        <span className="stat-chip" title="提取到邮箱"><Mail size={12} /> {withEmail}</span>
        <span className="stat-chip" title="提取到电话"><Phone size={12} /> {withPhone}</span>
        <span className="stat-chip" title="提取到社媒账号"><Share2 size={12} /> {withSocial}</span>
        <button
          type="button"
          className="live-results-panel-toggle"
          aria-label="收起实时采集结果"
          aria-expanded="true"
          aria-controls={contentId}
          onClick={() => onCollapsedChange(true)}
        ><PanelLeftClose aria-hidden="true" /></button>
      </div>
      <div className="live-results-list">
        {candidates.length === 0 && <div className={`live-empty ${taskStatus === 'failed' ? 'failed' : ''}`}>
          <span className="live-empty-radar"><Radar size={22} /></span>
          <p>{taskQueued ? '等待前序任务完成，轮到后会自动开始'
            : taskRunning ? '正在搜索，发现的客户会实时出现在这里'
              : taskStatus === 'failed' ? '采集失败，未生成候选'
                : taskStatus === 'cancelled' ? '采集已取消'
                  : '这次采集没有发现客户'}</p>
          {taskQueued && <small>排队期间不会切换或中断当前可见浏览器</small>}
          {taskRunning && <small>命中官网后会逐条补齐邮箱、电话和社媒账号</small>}
          {taskStatus === 'failed' && <small>请查看上方失败原因后重新开始</small>}
        </div>}
        {candidates.map((item) => <LiveRow key={item.candidate.candidateId} item={item} running={taskRunning} />)}
      </div>
      {finished && <p className="live-complete">
        <CheckCircle2 size={14} /> 采集完成，共 {candidates.length} 家候选企业，已汇入左侧线索池
      </p>}
    </div>
  </aside>
}

function LiveRow({ item, running }: { readonly item: ReviewCandidate; readonly running: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const { candidate } = item
  const emails = candidate.contacts.filter(({ kind }) => kind === 'email')
  const phones = candidate.contacts.filter(({ kind }) => kind === 'phone')
  const socials = candidate.contacts.filter(({ kind }) => (socialKinds as readonly string[]).includes(kind))
  const enriching = running && !candidate.sources[0]?.metadata?.websiteEnrichment
  const enrichmentStatus = candidate.sources[0]?.metadata?.websiteEnrichment
  const distanceKm = candidate.sources[0]?.metadata?.distanceKm
  const detailsId = `candidate-details-${candidate.candidateId}`
  const domain = candidate.primaryDomain ?? hostOf(candidate.websiteUrl)
  return <article className={`live-row ${expanded ? 'expanded' : ''}`}>
    <CandidateAvatar
      candidateId={candidate.candidateId}
      displayName={candidate.displayName}
      className="live-avatar"
    />
    <div className="live-row-main">
      <div className="live-row-name">
        <button
          type="button"
          className="live-row-toggle"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded((value) => !value)}
        >
          <strong>{candidate.displayName}</strong><ChevronDown size={14} aria-hidden="true" />
        </button>
        {enriching && <span className="live-row-pending"><i />抓取中</span>}
        {enrichmentStatus === 'failed' || enrichmentStatus === 'timed_out'
          ? <span className="live-row-pending failed">官网暂不可达</span>
          : enrichmentStatus === 'no_site' ? <span className="live-row-pending failed">未发现官网</span> : null}
      </div>
      <div className="live-row-contacts">
        {/* 官网此前只有展开才看得见。它是判断这家值不值得看的第一信号，收起态就该显示。 */}
        {domain
          ? <span title={candidate.websiteUrl ?? domain}><Globe2 size={12} /> {domain}</span>
          : <span className="missing"><Globe2 size={12} /> 未识别官网</span>}
        {emails.length > 0
          ? <span title={emails.map(({ value }) => value).join('\n')}><Mail size={12} /> {emails[0]!.value}{emails.length > 1 ? ` +${emails.length - 1}` : ''}</span>
          : <span className="missing"><Mail size={12} /> 无邮箱</span>}
        {phones.length > 0
          ? <span title={phones.map(({ value }) => value).join('\n')}><Phone size={12} /> {phones[0]!.value}{phones.length > 1 ? ` +${phones.length - 1}` : ''}</span>
          : <span className="missing"><Phone size={12} /> 无电话</span>}
        {socials.length > 0 && <span title={socials.map(({ value }) => value).join('\n')}><Share2 size={12} /> {socials.length} 个社媒</span>}
      </div>
      {expanded && <div id={detailsId} className="live-row-details">
        <span className="live-row-domain"><Globe2 size={12} /> {candidate.websiteUrl ?? candidate.primaryDomain ?? '未识别官网'}</span>
        {candidate.address && <span><MapPin size={12} /> {candidate.address}</span>}
        {typeof distanceKm === 'number' && <span><MapPin size={12} /> 距中心 {Math.round(distanceKm)} km</span>}
        <span>来源：{candidate.sources.map(({ provider, sourceUrl }) => `${provider} · ${sourceUrl}`).join('；')}</span>
        {emails.length > 1 && <span>全部邮箱：{emails.map(({ value }) => value).join('；')}</span>}
        {phones.length > 1 && <span>全部电话：{phones.map(({ value }) => value).join('；')}</span>}
        {socials.length > 0 && <span>社媒：{socials.map(({ value }) => value).join('；')}</span>}
      </div>}
    </div>
  </article>
}

/** 官网域名：优先用抽取出的可注册域，没有就从 URL 里取主机名。 */
function hostOf(websiteUrl?: string): string | undefined {
  if (!websiteUrl) return undefined
  try {
    return new URL(websiteUrl).hostname.replace(/^www\./u, '')
  } catch {
    return undefined
  }
}
