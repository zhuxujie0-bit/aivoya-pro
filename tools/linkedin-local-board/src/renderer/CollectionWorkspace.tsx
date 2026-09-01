import {
  Activity,
  ClipboardList,
  Linkedin,
  LockKeyhole,
  ShieldAlert,
  UserRound,
} from 'lucide-react'

import type { BoardState } from './board-state'
import { buildAccountView, buildFieldRows, buildProgress, buildRecentRows } from './view-model'

export function CollectionWorkspace({
  state,
  onOpenResults,
}: {
  readonly state: BoardState
  readonly onOpenResults: () => void
}) {
  const runtime = state.runtime
  const job = runtime.job as Record<string, unknown>
  const browser = runtime.browser as Record<string, unknown>
  const account = buildAccountView(runtime.account, browser)
  const progress = buildProgress({
    total: numberValue(job.total),
    completed: numberValue(job.completed),
    failed: numberValue(job.failed),
    needsHuman: numberValue(job.needsHuman),
  })
  const fields = buildFieldRows(runtime.currentRecord)
  const recent = buildRecentRows(runtime.recentResults)
  const needsHuman = browser.needsHuman === true || numberValue(job.needsHuman) > 0

  return <>
    <aside className="guided-panel" aria-label="采集任务面板">
      <header className="panel-header collection-header">
        <div>
          <span className="eyebrow">智能采集</span>
          <h1>AI 实时采集</h1>
        </div>
        <span className="collection-status">{stringValue(job.status) ?? '等待任务'}</span>
      </header>
      <div className="collection-panel-body">
        <section className="collection-card task-card" aria-labelledby="task-title">
          <div className="collection-card-heading"><ClipboardList size={16} /><span>当前任务</span></div>
          <h2 id="task-title">{stringValue(job.currentName) ?? '等待采集任务'}</h2>
          <p>{stringValue(job.currentAction) ?? '等待开始'}</p>
          <progress max={100} value={progress.percent} aria-label="采集进度" />
          <div className="progress-meta"><span>{progress.processed} / {numberValue(job.total)}</span><span>{progress.percent}%</span></div>
          <div className="summary-grid" aria-label="采集统计">
            <div><strong>{numberValue(job.completed)}</strong><span>成功</span></div>
            <div><strong>{numberValue(job.failed)}</strong><span>失败</span></div>
            <div><strong>{progress.needsHuman}</strong><span>需人工处理</span></div>
          </div>
        </section>

        <section className="collection-card account-card" aria-labelledby="account-title">
          {account.avatarAvailable && account.observedAt
            ? <img className="account-avatar" src={`/api/account/avatar?v=${encodeURIComponent(account.observedAt)}`} alt="当前登录账号头像" />
            : <div className="account-avatar-fallback"><UserRound size={20} /></div>}
          <div className="account-copy">
            <div className="collection-card-heading"><UserRound size={15} /><span>当前登录账号</span></div>
            <h2 id="account-title">{account.name}</h2>
            <p>{account.role}</p>
            {account.company && <p>{account.company}</p>}
            {account.location && <p>{account.location}</p>}
            {account.observedAt && <time className="account-observed" dateTime={account.observedAt}>观察于 {formatObservedAt(account.observedAt)}</time>}
          </div>
          <span className="browser-state">{stringValue(browser.status) ?? '等待登录'}</span>
          {needsHuman && <span className="human-alert"><ShieldAlert size={13} />请人工处理</span>}
        </section>

        <section className="collection-card fields-card" aria-labelledby="field-title">
          <div className="section-heading compact">
            <div><div className="collection-card-heading"><Activity size={15} /><span>当前联系人</span></div><h2 id="field-title">可入库字段</h2></div>
            <span className="field-note">只显示真实字段</span>
          </div>
          <div className="field-list" aria-live="polite">
            {fields.map((field) => <article className="field-row" key={field.key}>
              <div className="field-content"><span className="field-name">{field.name}</span><strong className={field.value ? undefined : 'muted'}>{field.valueLabel}</strong></div>
              <div className="field-meta"><span className="field-status">{field.status}</span>{field.evidence && <small>{field.evidence}</small>}</div>
            </article>)}
          </div>
        </section>

        <section className="collection-card recent-card" aria-labelledby="recent-title">
          <div className="collection-card-heading"><Activity size={15} /><span>本次任务</span></div>
          <h2 id="recent-title">最近结果</h2>
          <div className="recent-results" aria-live="polite">
            {recent.length === 0
              ? <p className="empty-state">完成采集后，结果会显示在这里。</p>
              : recent.slice(0, 8).map((result) => <article className="result-row" key={result.recordId}><div><strong>{result.name}</strong><span>{result.company}</span></div><span className="result-status">{result.status}</span></article>)}
          </div>
        </section>
      </div>
    </aside>

    <section className="workspace" aria-label="LinkedIn 可见浏览器">
      <header className="browser-chrome">
        <div className="chrome-tabs" role="tablist" aria-label="浏览器标签">
          <span className="chrome-tab active" role="tab" aria-selected="true"><Linkedin size={13} /> LinkedIn</span>
        </div>
        <div className="chrome-address"><LockKeyhole size={12} /><span className="address-dot idle" />{stringValue(browser.currentUrl) ?? '等待 AI 任务'}</div>
      </header>
      <div className={`automation-bar ${needsHuman ? 'needs-human' : ''}`} role="status" aria-live="polite">
        <span className={`auto-pulse ${needsHuman ? 'paused' : 'waiting'}`} />
        <span>{needsHuman ? '等待人工处理' : stringValue(job.status) === '等待任务' ? '等待 AI 任务' : 'AI 正在采集，浏览过程完全可见'}</span>
        <div className="auto-progress"><div className="auto-progress-track"><i style={{ width: `${progress.percent}%` }} /></div><small>{progress.processed}/{numberValue(job.total)} 位</small></div>
      </div>
      <div className="workspace-body">
        <div className="browser-native-slot" aria-label="可见 LinkedIn 浏览器" />
      </div>
      <footer className="result-tray">
        <span>采集结果</span><strong>{recent.length}</strong><small>位候选联系人</small>
        <button type="button" onClick={onOpenResults}>采集结果</button>
      </footer>
    </section>
  </>
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function formatObservedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间未知'
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
