import { Activity, ClipboardList, ExternalLink, MonitorUp, ShieldAlert, UserRound } from 'lucide-react'
import { FormEvent, useMemo, useState } from 'react'

import type { BoardState } from './board-state'
import { buildAccountView, buildFieldRows, buildProgress, buildRecentRows } from './view-model'

const SCOPE_OPTIONS = [
  ['PERSON_BASIC', '基础资料'], ['ABOUT', '简介'], ['EXPERIENCE', '经历'], ['EDUCATION', '教育'],
  ['SKILLS', '技能'], ['CONTACTS', '联系方式'], ['ACTIVITIES', '近期动态'], ['COMPANY_OVERVIEW', '公司概览'],
] as const

const STATUS_LABELS: Record<string, string> = {
  IDLE: '等待开始', RUNNING: '正在采集', PAUSED: '已暂停', BLOCKED: '需要人工处理', COMPLETED: '已完成', CANCELLED: '已取消',
}
const PHASE_LABELS: Record<string, string> = {
  SEARCH: '搜索条件', RESULTS: '读取候选', PROFILE_ENTRY: '进入人物资料', PROFILE_SECTION: '读取人物资料', COMPANY: '读取公司资料', COMMIT: '保存联系人', ADVANCE: '准备下一位',
}
const NEXT_STEP_LABELS: Record<string, string> = { START: '填写条件并开始', CONTINUE: '继续采集', PROFILE: '读取当前人物', RESULTS: '返回候选列表', RERUN_CURRENT: '从当前人物主页重新执行', USER_REVIEW: '请检查右侧页面后人工处理', RESULTS_CONTEXT: '查看采集结果' }

type CollectorApi = {
  startTask: (input: { requestNonce: string; search: { keyword: string; title: string; location: string }; scope: string[]; targetCount: number; activityLimit: number }) => Promise<unknown>
  pauseAndTakeOver: (input: { taskId: string; expectedEpoch: number }) => Promise<unknown>
  rerunCurrent: (input: { taskId: string; expectedEpoch: number }) => Promise<unknown>
  endTask: (input: { taskId: string; expectedEpoch: number }) => Promise<unknown>
}
function collectorApi(): CollectorApi | null { const value = (window as Window & { aivoyaLinkedInCollector?: CollectorApi }).aivoyaLinkedInCollector; return value && typeof value.startTask === 'function' ? value : null }

type BrowserBridgeApi = { beginLogin: () => Promise<unknown>; focusBrowser: () => Promise<unknown> }
function browserBridgeApi(): BrowserBridgeApi | null {
  const value = (window as Window & { aivoyaLinkedInBrowserBridge?: BrowserBridgeApi }).aivoyaLinkedInBrowserBridge
  return value && typeof value.beginLogin === 'function' && typeof value.focusBrowser === 'function' ? value : null
}

export function CollectionWorkspace({ state, onOpenResults, focusLogin = false, onFocusLogin, onExitFocus }: { readonly state: BoardState; readonly onOpenResults: () => void; readonly focusLogin?: boolean; readonly onFocusLogin?: () => void; readonly onExitFocus?: () => void }) {
  const runtime = state.runtime as BoardState['runtime'] & Record<string, unknown>
  const task = isRecord(runtime.task) ? runtime.task : (isRecord(runtime.job) ? runtime.job : {})
  const browser = runtime.browser
  const executionMode = stringValue(runtime.executionMode) ?? 'PREVIEW_READONLY'
  const bridge = isRecord(runtime.browserBridge) ? runtime.browserBridge : {}
  const bridgeMode = executionMode === 'BROWSER_BRIDGE'
  const bridgeAuthenticated = stringValue(bridge.status) === 'AUTHENTICATED'
  const account = buildAccountView(runtime.account, browser)
  const counts = isRecord(runtime.counts) ? runtime.counts : task
  const total = numberValue(counts.target ?? counts.total)
  const progress = buildProgress({ total, completed: numberValue(counts.completed), failed: numberValue(counts.failed), needsHuman: numberValue(counts.blocked ?? counts.needsHuman) })
  const fields = buildFieldRows(runtime.currentRecord, Array.isArray(runtime.currentEvidence) ? runtime.currentEvidence : [])
  const recent = buildRecentRows(runtime.recentResults)
  const status = stringValue(runtime.status ?? task.status) ?? 'IDLE'
  const statusLabel = STATUS_LABELS[status] ?? status
  const phaseLabel = PHASE_LABELS[stringValue(runtime.phase ?? task.phase) ?? ''] ?? '等待开始'
  const operator = stringValue(runtime.currentOperatorLabel) ?? '等待下一步'
  const controlled = executionMode === 'ELECTRON_CONTROLLED' && collectorApi() !== null
  const availability = isRecord(runtime.controlAvailability) ? runtime.controlAvailability : {}
  const currentTaskId = stringValue(runtime.taskId ?? task.taskId)
  const epoch = numberValue(runtime.epoch ?? task.epoch)
  const needsHuman = status === 'BLOCKED' || browser.needsHuman === true || progress.needsHuman > 0
  const [keyword, setKeyword] = useState(''); const [title, setTitle] = useState(''); const [location, setLocation] = useState(''); const [targetCount, setTargetCount] = useState('5'); const [activityLimit, setActivityLimit] = useState('3'); const [scope, setScope] = useState<string[]>(['PERSON_BASIC', 'EXPERIENCE']); const [pending, setPending] = useState(false)
  const api = collectorApi()
  const controls = useMemo(() => ({ start: controlled && availability.startTask !== false && status === 'IDLE' && keyword.trim().length > 0, pause: controlled && availability.pauseAndTakeOver !== false && status === 'RUNNING' && currentTaskId !== null, rerun: controlled && availability.rerunCurrent !== false && status === 'PAUSED' && currentTaskId !== null, end: controlled && availability.endTask !== false && status === 'RUNNING' && currentTaskId !== null }), [availability, controlled, currentTaskId, keyword, status])
  async function submit(event: FormEvent) { event.preventDefault(); if (!controls.start || !api) return; setPending(true); try { await api.startTask({ requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`, search: { keyword: keyword.trim(), title: title.trim(), location: location.trim() }, scope: [...scope].sort(), targetCount: Number(targetCount), activityLimit: Number(activityLimit) }) } finally { setPending(false) } }
  async function command(kind: 'pauseAndTakeOver' | 'rerunCurrent' | 'endTask') { if (!api || !currentTaskId || pending) return; if (kind === 'endTask' && typeof window.confirm === 'function' && !window.confirm('确认结束当前采集任务？已保存的联系人会保留。')) return; setPending(true); try { await api[kind]({ taskId: currentTaskId, expectedEpoch: epoch }) } finally { setPending(false) } }

  if (bridgeMode && !bridgeAuthenticated) return <BrowserLoginWorkspace bridge={bridge} />

  return <>
    <aside className="guided-panel" aria-label="采集任务面板">
      <header className="panel-header collection-header"><div><span className="eyebrow">领英 · 本地采集</span><h1>领英采集工作台</h1><h2 className="sr-only">AI 实时采集</h2></div><div className="header-actions">{focusLogin ? <button type="button" className="focus-exit" onClick={onExitFocus}>退出专注</button> : <button type="button" className="focus-login" onClick={onFocusLogin}>专注登录/验证</button>}<span className="collection-status">{statusLabel}</span></div></header>
      <div className="collection-panel-body">{focusLogin && <p className="focus-note">Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。</p>}
        <form className="collection-card task-card collection-form" onSubmit={submit} aria-label="采集条件"><div className="collection-card-heading"><ClipboardList size={16} /><span>采集条件</span></div><label className="collection-field">关键词 *<input aria-label="关键词" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="例如：工业自动化" /></label><div className="collection-field-row"><label className="collection-field">职位<input aria-label="职位" value={title} onChange={(event) => setTitle(event.target.value)} /></label><label className="collection-field">地区<input aria-label="地区" value={location} onChange={(event) => setLocation(event.target.value)} /></label></div><label className="collection-field">目标数量<select aria-label="目标数量" value={targetCount} onChange={(event) => setTargetCount(event.target.value)}><option value="5">5 位</option><option value="10">10 位</option><option value="20">20 位</option></select></label><label className="collection-field">动态读取上限<select aria-label="动态读取上限" value={activityLimit} onChange={(event) => setActivityLimit(event.target.value)}><option value="0">0 条</option><option value="3">3 条</option><option value="5">5 条</option></select></label><fieldset className="scope-fieldset"><legend>采集内容</legend>{SCOPE_OPTIONS.map(([value, label]) => <label key={value}><input type="checkbox" checked={scope.includes(value)} onChange={(event) => setScope((current) => event.target.checked ? [...current, value] : current.filter((item) => item !== value))} />{label}</label>)}</fieldset><button className="start-collection-button" type="submit" disabled={!controls.start || pending}>开始采集</button>{!controlled && <p className="readonly-note">仅桌面应用可执行采集；当前为本机只读预览。</p>}</form>
        <section className="collection-card account-card" aria-labelledby="account-title">{account.avatarAvailable && account.observedAt ? <img className="account-avatar" src={`/api/account/avatar?v=${encodeURIComponent(account.observedAt)}`} alt="当前登录账号头像" /> : <div className="account-avatar-fallback"><UserRound size={20} /></div>}<div className="account-copy"><div className="collection-card-heading"><UserRound size={15} /><span>当前登录账号</span></div><h2 id="account-title">{account.name}</h2><p>{account.role}</p>{account.company && <p>{account.company}</p>}{account.location && <p>{account.location}</p>}{account.observedAt && <time className="account-observed" dateTime={account.observedAt}>观察于 {formatObservedAt(account.observedAt)}</time>}</div><span className="browser-state">{stringValue(browser.status) ?? '等待登录'}</span>{needsHuman && <span className="human-alert"><ShieldAlert size={13} />请人工处理</span>}</section>
        <section className="collection-card task-status-card" aria-labelledby="status-title"><div className="collection-card-heading"><Activity size={15} /><span>任务状态</span></div><h2 id="status-title">{currentTaskId ? (isRecord(runtime.currentContact) && stringValue(runtime.currentContact.fullName)) ?? '当前联系人' : '等待开始'}</h2><p className="current-action">{operator} · {phaseLabel}</p><p className="safe-next-step">下一步：{NEXT_STEP_LABELS[stringValue(runtime.safeNextStep ?? task.safeNextStep) ?? ''] ?? '请人工确认'}</p><progress max={100} value={progress.percent} aria-label="采集进度" /><div className="progress-meta"><span>{progress.processed} / {total} 位</span><span>{progress.percent}%</span></div><div className="summary-grid" aria-label="采集统计"><div><strong>{numberValue(counts.completed)}</strong><span>已完成</span></div><div><strong>{numberValue(counts.failed)}</strong><span>失败</span></div><div><strong>{progress.needsHuman}</strong><span>人工处理</span></div></div>{stringValue(runtime.blockedReason ?? task.blockedReason) && <p className="blocked-reason">{stringValue(runtime.blockedReason ?? task.blockedReason)}</p>}</section>
        <section className="collection-card fields-card" aria-labelledby="field-title"><div className="section-heading compact"><div><div className="collection-card-heading"><Activity size={15} /><span>当前联系人</span></div><h2 id="field-title">字段与证据</h2></div><span className="field-note">UNKNOWN 不代表否定</span></div><div className="field-list" aria-live="polite">{fields.map((field) => <article className="field-row" key={field.key}><div className="field-content"><span className="field-name">{field.name}</span><strong className={field.value ? undefined : 'muted'}>{field.valueLabel}</strong></div><div className="field-meta"><span className="field-status">{field.status}</span>{field.evidence && <small>{field.evidence}</small>}</div></article>)}</div></section>
        <section className="collection-card controls-card" aria-label="任务控制"><div className="control-row"><button type="button" onClick={() => void command('pauseAndTakeOver')} disabled={!controls.pause || pending}>暂停并接管</button><button type="button" onClick={() => void command('rerunCurrent')} disabled={!controls.rerun || pending}>从当前人物重新执行</button><button type="button" className="danger-control" onClick={() => void command('endTask')} disabled={!controls.end || pending}>结束任务</button></div>{status === 'PAUSED' && <p className="control-hint">右侧页面已交给你；重新执行会从当前人物的规范主页开始。</p>}</section>
        <section className="collection-card recent-card" aria-labelledby="recent-title"><div className="collection-card-heading"><Activity size={15} /><span>本次任务</span></div><h2 id="recent-title">最近结果</h2><div className="recent-results" aria-live="polite">{recent.length === 0 ? <p className="empty-state">完成采集后，结果会显示在这里。</p> : recent.slice(0, 8).map((result) => <article className="result-row" key={result.recordId}><div><strong>{result.name}</strong><span>{result.company}</span></div><span className="result-status">{result.status}</span></article>)}</div></section>
      </div>
    </aside>
    <section className="workspace" aria-label="LinkedIn 可见浏览器"><div className={`automation-bar ${needsHuman ? 'needs-human' : ''}`} role="status" aria-live="polite"><span className={`auto-pulse ${needsHuman ? 'paused' : 'waiting'}`} />{focusLogin ? <><span>请在右侧完成登录或验证</span><small className="focus-operator">{operator}</small></> : <span>{needsHuman ? '需要人工处理' : statusLabel} · {operator}</span>}<div className="auto-progress"><div className="auto-progress-track"><i style={{ width: `${progress.percent}%` }} /></div><small>{progress.processed}/{total} 位</small></div></div><div className="workspace-body">{bridgeMode ? <ExternalBrowserStage bridge={bridge} /> : <div className="browser-native-slot" aria-label="可见 LinkedIn 浏览器" />}</div><footer className="result-tray"><span>采集结果</span><strong>{recent.length}</strong><small>位候选联系人</small><button type="button" aria-label="采集结果" onClick={onOpenResults}>查看采集结果</button></footer></section>
  </>
}

function BrowserLoginWorkspace({ bridge }: { readonly bridge: Record<string, unknown> }) {
  const api = browserBridgeApi()
  const [pending, setPending] = useState(false)
  const status = stringValue(bridge.status) ?? 'UNPAIRED'
  const statusLabel = bridgeStatusLabel(status)
  const begin = async () => { if (!api || pending) return; setPending(true); try { await api.beginLogin() } finally { setPending(false) } }
  const focus = async () => { if (!api || pending) return; setPending(true); try { await api.focusBrowser() } finally { setPending(false) } }
  return <>
    <aside className="guided-panel" aria-label="采集任务面板">
      <header className="panel-header collection-header"><div><span className="eyebrow">领英 · 系统浏览器</span><h1>领英采集工作台</h1></div><span className="collection-status">{statusLabel}</span></header>
      <div className="collection-panel-body login-assistant-body"><section className="collection-card task-card login-assistant-card" aria-labelledby="browser-login-title">
        <div className="collection-card-heading"><MonitorUp size={16} /><span>登录助手</span></div><h2 id="browser-login-title">连接系统浏览器</h2>
        <p>在 Microsoft Edge 中使用现有 Google、Passkey 或 LinkedIn 登录。密码、Cookie 和验证码不会传给 Aivoya。</p>
        <ol className="login-steps"><li>安装并启用 Aivoya Edge 扩展</li><li>在 Edge 中人工完成 LinkedIn 登录</li><li>登录成功后自动恢复采集面板</li></ol>
        <button type="button" className="start-collection-button" onClick={() => void begin()} disabled={!api || pending}>{status === 'UNPAIRED' ? '在 Edge 登录 LinkedIn' : '重新打开 Edge'}</button>
        <button type="button" className="secondary-browser-button" onClick={() => void focus()} disabled={!api || pending}>聚焦 Edge</button>
        {!api && <p className="readonly-note">仅签名桌面应用可发起浏览器配对。</p>}
      </section></div>
    </aside>
    <section className="workspace" aria-label="系统浏览器运行区"><div className="automation-bar" role="status" aria-live="polite"><span className="auto-pulse waiting" /><span>{statusLabel}</span></div><div className="workspace-body"><div className="external-browser-stage"><MonitorUp size={38} /><h2>LinkedIn 已在 Edge 中打开</h2><p>登录和安全验证全部在系统浏览器中完成。</p><button type="button" onClick={() => void focus()} disabled={!api || pending}><ExternalLink size={15} />打开或聚焦 Edge</button></div></div></section>
  </>
}

function ExternalBrowserStage({ bridge }: { readonly bridge: Record<string, unknown> }) {
  const api = browserBridgeApi()
  return <div className="external-browser-stage"><MonitorUp size={38} /><h2>系统浏览器已连接</h2><p>{stringValue(bridge.profileUrl) ?? '已验证 LinkedIn 登录状态'}</p><button type="button" onClick={() => void api?.focusBrowser()} disabled={!api}><ExternalLink size={15} />聚焦当前 LinkedIn</button></div>
}

function bridgeStatusLabel(status: string): string {
  return ({ UNPAIRED: '尚未连接', PAIRING: '正在配对', WAITING_FOR_LOGIN: '等待你登录', SECURITY_CHECK: '等待你完成安全验证', UNKNOWN: '页面状态待确认' } as Record<string, string>)[status] ?? '等待连接'
}

function stringValue(value: unknown): string | null { return typeof value === 'string' && value.trim() !== '' ? value : null }
function numberValue(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0 }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function formatObservedAt(value: string): string { const date = new Date(value); if (Number.isNaN(date.getTime())) return '时间未知'; const pad = (part: number) => String(part).padStart(2, '0'); return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}` }
