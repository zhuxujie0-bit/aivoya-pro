import { CheckCircle2, ChevronDown, Globe2, Mail, MapPin, PanelLeftClose, PanelLeftOpen, Phone, Radar, Share2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import type { ReviewCandidate } from './results-filter.js'
import { CandidateAvatar } from './CandidateAvatar.js'
import { useT } from '../../i18n/use-locale.js'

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
  const t = useT()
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

  if (collapsed) return <aside className="live-results collapsed" aria-label={t('live.collapsedLabel')}>
    <span id={contentId} hidden />
    <button
      type="button"
      className="live-results-panel-toggle collapsed"
      aria-label={t('live.expand')}
      aria-expanded="false"
      aria-controls={contentId}
      onClick={() => onCollapsedChange(false)}
    >
      <PanelLeftOpen aria-hidden="true" />
      <strong>{candidates.length}</strong>
      <small>{t('live.companies')}</small>
    </button>
  </aside>

  return <aside className="live-results" aria-label={t('live.label')}>
    <div id={contentId} className="live-results-content">
      <div className="live-stats">
        <span className="stat-chip total"><strong>{candidates.length}</strong> {t('live.companies')}</span>
        <span className="stat-chip" title={t('live.hasWebsite')}><Globe2 size={12} /> {withWebsite}</span>
        <span className="stat-chip" title={t('live.hasEmail')}><Mail size={12} /> {withEmail}</span>
        <span className="stat-chip" title={t('live.hasPhone')}><Phone size={12} /> {withPhone}</span>
        <span className="stat-chip" title={t('live.hasSocial')}><Share2 size={12} /> {withSocial}</span>
        <button
          type="button"
          className="live-results-panel-toggle"
          aria-label={t('live.collapse')}
          aria-expanded="true"
          aria-controls={contentId}
          onClick={() => onCollapsedChange(true)}
        ><PanelLeftClose aria-hidden="true" /></button>
      </div>
      <div className="live-results-list">
        {candidates.length === 0 && <div className={`live-empty ${taskStatus === 'failed' ? 'failed' : ''}`}>
          <span className="live-empty-radar"><Radar size={22} /></span>
          <p>{taskQueued ? t('live.queued')
            : taskRunning ? t('live.running')
              : taskStatus === 'failed' ? t('live.failed')
                : taskStatus === 'cancelled' ? t('live.cancelled')
                  : t('live.empty')}</p>
          {taskQueued && <small>{t('live.queuedHint')}</small>}
          {taskRunning && <small>{t('live.runningHint')}</small>}
          {taskStatus === 'failed' && <small>{t('live.failedHint')}</small>}
        </div>}
        {candidates.map((item) => <LiveRow key={item.candidate.candidateId} item={item} running={taskRunning} />)}
      </div>
      {finished && <p className="live-complete">
        <CheckCircle2 size={14} /> {t('live.complete', { n: candidates.length })}
      </p>}
    </div>
  </aside>
}

function LiveRow({ item, running }: { readonly item: ReviewCandidate; readonly running: boolean }) {
  const t = useT()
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
        {enriching && <span className="live-row-pending"><i />{t('lr.fetching')}</span>}
        {enrichmentStatus === 'failed' || enrichmentStatus === 'timed_out'
          ? <span className="live-row-pending failed">{t('lr.siteUnreachable')}</span>
          : enrichmentStatus === 'no_site' ? <span className="live-row-pending failed">{t('lr.noSite')}</span> : null}
      </div>
      <div className="live-row-contacts">
        {/* 官网此前只有展开才看得见。它是判断这家值不值得看的第一信号，收起态就该显示。 */}
        {domain
          ? <span title={candidate.websiteUrl ?? domain}><Globe2 size={12} /> {domain}</span>
          : <span className="missing"><Globe2 size={12} /> {t('lr.noWebsite')}</span>}
        {emails.length > 0
          ? <span title={emails.map(({ value }) => value).join('\n')}><Mail size={12} /> {emails[0]!.value}{emails.length > 1 ? ` +${emails.length - 1}` : ''}</span>
          : <span className="missing"><Mail size={12} /> {t('lr.noEmail')}</span>}
        {phones.length > 0
          ? <span title={phones.map(({ value }) => value).join('\n')}><Phone size={12} /> {phones[0]!.value}{phones.length > 1 ? ` +${phones.length - 1}` : ''}</span>
          : <span className="missing"><Phone size={12} /> {t('lr.noPhone')}</span>}
        {socials.length > 0 && <span title={socials.map(({ value }) => value).join('\n')}><Share2 size={12} /> {t('lr.socialCount', { n: socials.length })}</span>}
      </div>
      {expanded && <div id={detailsId} className="live-row-details">
        <span className="live-row-domain"><Globe2 size={12} /> {candidate.websiteUrl ?? candidate.primaryDomain ?? t('lr.noWebsite')}</span>
        {candidate.address && <span><MapPin size={12} /> {candidate.address}</span>}
        {typeof distanceKm === 'number' && <span><MapPin size={12} /> {t('lr.distance', { km: Math.round(distanceKm) })}</span>}
        <span>{t('lr.sources')}{candidate.sources.map(({ provider, sourceUrl }) => `${provider} · ${sourceUrl}`).join('；')}</span>
        {emails.length > 1 && <span>{t('lr.allEmails')}{emails.map(({ value }) => value).join('；')}</span>}
        {phones.length > 1 && <span>{t('lr.allPhones')}{phones.map(({ value }) => value).join('；')}</span>}
        {socials.length > 0 && <span>{t('lr.socials')}{socials.map(({ value }) => value).join('；')}</span>}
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
