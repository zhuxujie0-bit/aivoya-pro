import { Activity, ClipboardList, MonitorUp, ShieldAlert, UserRound } from 'lucide-react'
import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react'

import type { BoardState } from '../renderer/board-state'
import { bridgeStatusLabel, buildWorkbenchView, type AccountView, type WorkbenchView } from '../renderer/view-model'

const SCOPE_OPTIONS = [
  ['PERSON_BASIC', '基础资料'], ['ABOUT', '简介'], ['EXPERIENCE', '经历'], ['EDUCATION', '教育'],
  ['SKILLS', '技能'], ['CONTACTS', '联系方式'], ['ACTIVITIES', '近期动态'], ['COMPANY_OVERVIEW', '公司概览'],
] as const

// 扩展载体已改为全量采集（collector-content.js 的 READ_PROFILE 读取页面全部可见模块），
// 不再按 scope 选择性解析，因此没有"已实现清单"这个概念；SCOPE_OPTIONS 仅桌面端使用。

/** 浏览器扩展单次任务的真实上限，与 service-worker.js 的 MAX_TASK_TARGET 对应（任务五：10 → 20）。 */
const LIVE_TARGET_OPTIONS = ['5', '10', '20'] as const
const DESKTOP_TARGET_OPTIONS = ['5', '10', '20'] as const

/** 已知的「读不到账号资料」兜底文案，来自 view-model.ts 的 buildAccountView。 */
const ACCOUNT_UNRESOLVED_NAME = '正在读取账号资料'
/**
 * account 对象存在但 fullName 是 null 时 buildAccountView 落地的措辞——真机验证过：
 * Me 控件兜底常常只读到头像、img.alt 是空的，姓名确实拿不到。这句原本是给「资料确实
 * 没返回」设计的，读起来仍是「读不到」的口吻，在扩展载体里应该换成更平实的「已登录」。
 */
const ACCOUNT_NAME_MISSING = '账号资料未返回'

export interface CollectorController {
  startTask: (input: { requestNonce: string; search: { keyword: string; title: string; location: string }; scope: string[]; targetCount: number; activityLimit: number }) => Promise<unknown>
  pauseAndTakeOver: (input: { taskId: string; expectedEpoch: number }) => Promise<unknown>
  rerunCurrent: (input: { taskId: string; expectedEpoch: number }) => Promise<unknown>
  endTask: (input: { taskId: string; expectedEpoch: number }) => Promise<unknown>
}

/**
 * 浏览器扩展载体的实时控制入口。桌面客户端走 CollectorController，
 * 两者互不覆盖：传入 liveControls 时，开始/暂停/继续/停止一律以它为准。
 */
export interface LiveCollectorControls {
  readonly canStart: boolean
  readonly canPause: boolean
  readonly canResume: boolean
  readonly canStop: boolean
  /**
   * keyword 非空时，service worker 会先把目标 LinkedIn 标签页导航到搜索结果页
   * 再开始采集；留空则维持原有行为——采集用户已经在页面上搜好的结果。
   */
  readonly onStart: (targetCount: number, keyword: string) => void | Promise<unknown>
  readonly onPause: () => void | Promise<unknown>
  readonly onResume: () => void | Promise<unknown>
  readonly onStop: () => void | Promise<unknown>
}

export interface LiveLogEntry {
  readonly at: string
  readonly step: string | null
  readonly status: string | null
  readonly note: string | null
}

export interface CollectorPanelProps {
  readonly state: BoardState
  /** 载体注入的采集控制器；为 null 时面板保持只读。 */
  readonly controller: CollectorController | null
  /** 扩展载体的实时控制；传入后开始按钮真正可用。 */
  readonly liveControls?: LiveCollectorControls | null
  /** 调度器执行日志，最新在前。让用户看得见采集正在推进。 */
  readonly liveLog?: readonly LiveLogEntry[]
  /** 覆盖头部状态徽标，扩展载体用调度器状态。 */
  readonly statusLabelOverride?: string | null
  readonly view?: WorkbenchView
  readonly focusLogin?: boolean
  readonly onFocusLogin?: () => void
  readonly onExitFocus?: () => void
  /** 面板顶部标签，桌面客户端与扩展用不同措辞标明载体。 */
  readonly eyebrow?: string
  /** 载体专属的头部控件，例如扩展的收起按钮。 */
  readonly headerSlot?: ReactNode
  /**
   * 头像来源。桌面客户端走本地接口（CDN 地址已在服务端剥离），
   * 浏览器扩展直接复用页面已加载的 licdn 图。返回 null 表示不渲染头像。
   */
  readonly avatarSrc?: (account: AccountView) => string | null
  readonly readonlyNote?: string
  /**
   * 「专注登录/验证」是桌面客户端把系统浏览器带到前台的概念。
   * 浏览器扩展里用户已经在页面上，没有可切换的东西，传 false 隐藏整块入口。
   */
  readonly showFocusControls?: boolean
  /**
   * 本轮任务开始时实际使用的搜索条件回显（例如页面 URL 里的关键词）。
   * 不传则不渲染——桌面客户端有自己的搜索条件表单，不需要这行。
   */
  readonly roundSearchLabel?: string | null
}

function localAvatarSrc(account: AccountView): string | null {
  return account.observedAt ? `/api/account/avatar?v=${encodeURIComponent(account.observedAt)}` : null
}

/**
 * 采集工作台左侧面板。桌面客户端与浏览器扩展共用，
 * 差异只通过 props 注入，不复制 JSX。
 */
export function CollectorPanel({
  state,
  controller,
  liveControls = null,
  liveLog = [],
  statusLabelOverride = null,
  view,
  focusLogin = false,
  onFocusLogin,
  onExitFocus,
  eyebrow = '领英 · 本地采集',
  headerSlot,
  avatarSrc = localAvatarSrc,
  readonlyNote = '仅桌面应用可执行采集；当前为本机只读预览。',
  showFocusControls = true,
  roundSearchLabel = null,
}: CollectorPanelProps) {
  const workbench = view ?? buildWorkbenchView(
    state.runtime as unknown as Record<string, unknown>,
    { hasController: controller !== null },
  )
  const { account, browser, counts, total, progress, fields, recent, status, statusLabel, phaseLabel, operator, controlled, availability, taskId, epoch, needsHuman } = workbench

  /** 浏览器扩展的实时调度：搜索条件已经在真实 LinkedIn 页面里由用户填过了，
   * 这里的表单只负责数量与内容范围，不重复一遍搜索条件。 */
  const isLive = liveControls !== null

  const [keyword, setKeyword] = useState('')
  const [title, setTitle] = useState('')
  const [location, setLocation] = useState('')
  const [targetCount, setTargetCount] = useState('5')
  const [activityLimit, setActivityLimit] = useState('3')
  const [scope, setScope] = useState<string[]>(['PERSON_BASIC', 'EXPERIENCE'])
  const [pending, setPending] = useState(false)
  const [showAllRecent, setShowAllRecent] = useState(false)

  // 口径统一：分子只用「已成功」对齐分母「目标数」，避免出现「6 / 5 位」还显示 100% 的自相矛盾。
  // 失败次数单独展示，不混进这个比例里。
  const completedCount = numberValue(counts.completed)
  const failedCount = numberValue(counts.failed)
  const targetTotal = total
  const boundedPercent = targetTotal === 0 ? 0 : Math.min(100, Math.round((completedCount / targetTotal) * 100))
  const isTerminalStatus = status === 'COMPLETED' || status === 'CANCELLED'
  // 新版领英搜索页导航里没有本人主页链接，账号资料解析不出来时会一直停在这个进行时文案。
  // 这属于页面解析问题，只在浏览器扩展载体上出现（桌面客户端走另一条数据管道，
  // 同样的文案在那边就是「资料确实还没返回」的正常进行态，不能一并改写）。
  const accountUnresolved = isLive && account.name === ACCOUNT_UNRESOLVED_NAME
  // 任务四的顶栏 Me 控件兜底只读得到姓名+头像，headline/公司都是 null，view-model 的
  // buildAccountView 对此的落地文案是「职位尚未声明」——那是给"资料页解析完整但确实没填
  // 职位"设计的措辞，用在"我们压根没读到这个字段"上会显得像编造。只在扩展载体里把这句
  // 换成更诚实的「——」，桌面客户端不受影响（那边走的是另一条数据管道）。
  const roleDisplay = isLive && account.role === '职位尚未声明' ? '——' : account.role
  // 真机验证过：Me 控件常常只读得到头像，姓名（img.alt/aria-label/title 全试过）确实
  // 拿不到。有头像就该显示账号已登录，不能因为姓名缺一个字段就整体退回「读不到」的旁路——
  // 那个旁路是给「连头像都没有」的更差情形设计的（accountUnresolved）。
  const nameDisplay = isLive && account.name === ACCOUNT_NAME_MISSING ? '已登录' : account.name

  const controls = useMemo(() => (liveControls
    ? { start: liveControls.canStart, pause: false, rerun: false, end: false }
    : {
      start: controlled && availability.startTask !== false && status === 'IDLE' && keyword.trim().length > 0,
      pause: controlled && availability.pauseAndTakeOver !== false && status === 'RUNNING' && taskId !== null,
      rerun: controlled && availability.rerunCurrent !== false && status === 'PAUSED' && taskId !== null,
      end: controlled && availability.endTask !== false && status === 'RUNNING' && taskId !== null,
    }), [availability, controlled, taskId, keyword, status, liveControls])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!controls.start) return
    if (liveControls) {
      setPending(true)
      try { await liveControls.onStart(Number(targetCount), keyword.trim()) } finally { setPending(false) }
      return
    }
    if (!controller) return
    setPending(true)
    try {
      await controller.startTask({
        requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        search: { keyword: keyword.trim(), title: title.trim(), location: location.trim() },
        scope: [...scope].sort(),
        targetCount: Number(targetCount),
        activityLimit: Number(activityLimit),
      })
    } finally { setPending(false) }
  }

  async function command(kind: 'pauseAndTakeOver' | 'rerunCurrent' | 'endTask') {
    if (!controller || !taskId || pending) return
    if (kind === 'endTask' && typeof window.confirm === 'function' && !window.confirm('确认结束当前采集任务？已保存的联系人会保留。')) return
    setPending(true)
    try { await controller[kind]({ taskId, expectedEpoch: epoch }) } finally { setPending(false) }
  }

  return <aside className="guided-panel" aria-label="采集任务面板">
    <header className="panel-header collection-header">
      {headerSlot}
      <div className="panel-header-title-row">
        <div><span className="eyebrow">{eyebrow}</span><h1>领英采集工作台</h1><h2 className="sr-only">AI 实时采集</h2></div>
        <div className="header-actions">
          {showFocusControls && (focusLogin
            ? <button type="button" className="focus-exit" onClick={onExitFocus}>退出专注</button>
            : <button type="button" className="focus-login" onClick={onFocusLogin}>专注登录/验证</button>)}
          <span className={`collection-status${isTerminalStatus ? ' is-done' : ''}`}>{statusLabelOverride ?? statusLabel}</span>
        </div>
      </div>
    </header>
    <div className="collection-panel-body">
      {focusLogin && <p className="focus-note">Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。</p>}

      <form className="collection-card task-card collection-form" onSubmit={submit} aria-label="采集条件">
        <div className="collection-card-heading"><ClipboardList size={16} /><span>采集条件</span></div>
        {!isLive && <label className="collection-field">关键词 *<input aria-label="关键词" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="例如：工业自动化" /></label>}
        {!isLive && <div className="collection-field-row">
          <label className="collection-field">职位<input aria-label="职位" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label className="collection-field">地区<input aria-label="地区" value={location} onChange={(event) => setLocation(event.target.value)} /></label>
        </div>}
        {isLive && <label className="collection-field">关键词（可选）<input aria-label="关键词" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="留空则采集当前页面已经搜好的结果" /></label>}
        {isLive && <p className="readonly-note">填了关键词，点开始会自动帮你跳转到领英搜索结果页再采集；留空则维持现状，采集你已经在右侧页面搜过的结果。职位、地区暂不支持，可以写进关键词里。</p>}
        <label className="collection-field">目标数量<select aria-label="目标数量" value={targetCount} onChange={(event) => setTargetCount(event.target.value)}>{(isLive ? LIVE_TARGET_OPTIONS : DESKTOP_TARGET_OPTIONS).map((value) => <option key={value} value={value}>{value} 位</option>)}</select></label>
        {!isLive && <label className="collection-field">动态读取上限<select aria-label="动态读取上限" value={activityLimit} onChange={(event) => setActivityLimit(event.target.value)}><option value="0">0 条</option><option value="3">3 条</option><option value="5">5 条</option></select></label>}
        {/* 扩展载体按铭哥指令全量采集（「能获取的信息全部获取」），不提供选择性开关——
            提供勾不生效的开关比不提供更糟。桌面端仍保留原勾选。 */}
        {isLive
          ? <fieldset className="scope-fieldset"><legend>采集内容</legend>
            <p className="scope-full-note">全量采集：基础资料、经历、简介、教育、技能、联系方式（仅页面明确展示的）、近期动态、关注者数、头像，以及页面上出现的其余全部公开模块。读不到的字段如实留空，不猜测。</p>
          </fieldset>
          : <fieldset className="scope-fieldset"><legend>采集内容</legend>{SCOPE_OPTIONS.map(([value, label]) => <label key={value}>
            <input
              type="checkbox"
              checked={scope.includes(value)}
              onChange={(event) => setScope((current) => event.target.checked ? [...current, value] : current.filter((item) => item !== value))}
            />
            {label}
          </label>)}</fieldset>}
        <button className="start-collection-button" type="submit" disabled={!controls.start || pending}>开始采集</button>
        {!controlled && !liveControls && <p className="readonly-note">{readonlyNote}</p>}
      </form>

      <section className="collection-card account-card" aria-labelledby="account-title">
        <AccountAvatar account={account} avatarSrc={avatarSrc} />
        <div className="account-copy">
          <div className="collection-card-heading"><UserRound size={15} /><span>当前登录账号</span></div>
          {accountUnresolved
            ? <>
              <h2 id="account-title">账号资料暂时读不到</h2>
              <p>这个页面的导航里没有指向你本人主页的链接，暂时解析不出姓名与头像；不影响下方的采集功能。</p>
              <p>打开你自己的 LinkedIn 主页可以让这里补上资料。</p>
            </>
            : <>
              <h2 id="account-title">{nameDisplay}</h2>
              <p>{roleDisplay}</p>
              {account.company && <p>{account.company}</p>}
              {account.location && <p>{account.location}</p>}
              {account.observedAt && <time className="account-observed" dateTime={account.observedAt}>观察于 {formatObservedAt(account.observedAt)}</time>}
            </>}
        </div>
        <span className="browser-state">{stringValue(browser.status) ?? '等待登录'}</span>
        {needsHuman && <span className="human-alert"><ShieldAlert size={13} />请人工处理</span>}
      </section>

      <section className="collection-card task-status-card" aria-labelledby="status-title">
        <div className="collection-card-heading"><Activity size={15} /><span>任务状态</span></div>
        <h2 id="status-title">{workbench.contactName}</h2>
        <p className="current-action">{operator} · {phaseLabel}</p>
        {isTerminalStatus
          ? <p className="safe-next-step">已结束：{numberValue(counts.completed)} 已完成 / {numberValue(counts.failed)} 失败，可在下方查看结果</p>
          : <p className="safe-next-step">下一步：{workbench.nextStepLabel}</p>}
        {roundSearchLabel && <p className="round-search-label">本轮搜索条件：{roundSearchLabel}</p>}
        <progress max={100} value={boundedPercent} aria-label="采集进度" />
        <div className="progress-meta">
          <span>{completedCount} / {targetTotal} 位{failedCount > 0 ? ` · 另有 ${failedCount} 次失败` : ''}</span>
          <span>{boundedPercent}%</span>
        </div>
        <div className="summary-grid" aria-label="采集统计">
          <div><strong>{completedCount}</strong><span>已完成</span></div>
          <div><strong>{failedCount}</strong><span>失败</span></div>
          <div><strong>{progress.needsHuman}</strong><span>人工处理</span></div>
        </div>
        {workbench.blockedReason && <p className="blocked-reason">{workbench.blockedReason}</p>}
      </section>

      <section className="collection-card fields-card" aria-labelledby="field-title">
        <div className="section-heading compact">
          <div><div className="collection-card-heading"><Activity size={15} /><span>资料字段</span></div><h2 id="field-title">字段与证据</h2></div>
          <span className="field-note">「尚未获取」不代表信息不存在，只是还没读到</span>
        </div>
        <div className="field-list" aria-live="polite">{fields.map((field) => <article className="field-row" key={field.key}>
          <div className="field-content"><span className="field-name">{field.name}</span><strong className={field.value ? undefined : 'muted'}>{field.valueLabel}</strong></div>
          <div className="field-meta"><span className="field-status">{field.status}</span>{field.evidence && <small>{field.evidence}</small>}</div>
        </article>)}</div>
      </section>

      <section className="collection-card controls-card" aria-label="任务控制">
        <div className="control-row">
          {liveControls
            ? <>
              <button type="button" onClick={() => void liveControls.onPause()} disabled={!liveControls.canPause || pending}>暂停</button>
              <button type="button" onClick={() => void liveControls.onResume()} disabled={!liveControls.canResume || pending}>继续</button>
              <button type="button" className="danger-control" onClick={() => void liveControls.onStop()} disabled={!liveControls.canStop || pending}>停止</button>
            </>
            : <>
              <button type="button" onClick={() => void command('pauseAndTakeOver')} disabled={!controls.pause || pending}>暂停并接管</button>
              <button type="button" onClick={() => void command('rerunCurrent')} disabled={!controls.rerun || pending}>从当前人物重新执行</button>
              <button type="button" className="danger-control" onClick={() => void command('endTask')} disabled={!controls.end || pending}>结束任务</button>
            </>}
        </div>
        {status === 'PAUSED' && !liveControls && <p className="control-hint">右侧页面已交给你；重新执行会从当前人物的规范主页开始。</p>}
        {liveControls && status === 'PAUSED' && <p className="control-hint">已在当前动作边界暂停；点「继续」从断点接着采。</p>}
      </section>

      {liveControls && <section className="collection-card log-card" aria-labelledby="log-title">
        <div className="collection-card-heading"><Activity size={15} /><span>执行过程</span></div>
        <h2 id="log-title">执行日志</h2>
        <div className="execution-log" aria-live="polite" aria-label="执行日志列表">{liveLog.length === 0
          ? <p className="empty-state">开始采集后，每一步都会显示在这里。</p>
          : liveLog.slice(0, 12).map((entry, index) => <article className="log-row" key={`${entry.at}-${index}`}>
            <span className="log-time">{formatClock(entry.at)}</span>
            <span className="log-note">{entry.note ?? entry.step ?? '—'}</span>
            <span className="log-status">{entry.status ?? ''}</span>
          </article>)}</div>
      </section>}

      <section className="collection-card recent-card" aria-labelledby="recent-title">
        <div className="section-heading compact">
          <div><div className="collection-card-heading"><Activity size={15} /><span>本次任务</span></div><h2 id="recent-title">最近结果</h2></div>
          {recent.length > 8 && <button type="button" className="view-all-button" onClick={() => setShowAllRecent((current) => !current)}>
            {showAllRecent ? '收起' : `查看全部（${recent.length}）`}
          </button>}
        </div>
        <div className="recent-results" aria-live="polite">{recent.length === 0
          ? <p className="empty-state">完成采集后，结果会显示在这里。</p>
          : (showAllRecent ? recent : recent.slice(0, 8)).map((result) => <article className="result-row" key={result.recordId}><div><strong>{result.name}</strong><span>{result.company}</span></div><span className="result-status">{result.status}</span></article>)}</div>
      </section>
    </div>
  </aside>
}

/**
 * 头像加载失败就退回占位图标，不留空白破图。
 * 常见失败原因：登录会话过期导致 CDN 403，或页面 CSP 拦下注入的图片。
 */
function AccountAvatar({ account, avatarSrc }: { readonly account: AccountView; readonly avatarSrc: (account: AccountView) => string | null }) {
  const src = account.avatarAvailable ? avatarSrc(account) : null
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [src])

  if (!src || failed) return <div className="account-avatar-fallback"><UserRound size={20} /></div>
  return <img
    className="account-avatar"
    src={src}
    alt="当前登录账号头像"
    // 不用 loading="lazy"：Chromium 对扩展注入的 lazy 图会错误套用页面 CSP。
    loading="eager"
    onError={() => setFailed(true)}
  />
}

export interface LoginAssistantCopy {
  readonly heading: string
  readonly description: string
  readonly steps: readonly string[]
  /** 不传则不渲染按钮：浏览器扩展载体里用户已经在页面上，没有可代打开的东西。 */
  readonly primaryLabel?: string
  readonly secondaryLabel?: string
}

export interface LoginAssistantPanelProps {
  readonly bridge: Record<string, unknown>
  readonly copy: LoginAssistantCopy
  readonly onBeginLogin?: () => void
  readonly onFocusBrowser?: () => void
  readonly disabled?: boolean
  readonly unavailableNote?: string
  readonly eyebrow?: string
  readonly headerSlot?: ReactNode
  /** 覆盖头部状态徽标，用于 UNKNOWN 这类不能表述为「未登录」的状态。 */
  readonly statusLabel?: string
}

/**
 * 尚未进入采集工作台时占位的助手面板。外框尺寸与采集面板一致。
 * 文案由载体注入：桌面客户端要引导到系统浏览器，浏览器扩展只需引导用户在当前页面操作。
 */
export function LoginAssistantPanel({
  bridge, copy, onBeginLogin, onFocusBrowser, disabled = false,
  unavailableNote, eyebrow = '领英 · 系统浏览器', headerSlot, statusLabel,
}: LoginAssistantPanelProps) {
  const status = stringValue(bridge.status) ?? 'UNPAIRED'
  return <aside className="guided-panel" aria-label="采集任务面板">
    <header className="panel-header collection-header">
      {headerSlot}
      <div className="panel-header-title-row">
        <div><span className="eyebrow">{eyebrow}</span><h1>领英采集工作台</h1></div>
        <div className="header-actions"><span className="collection-status">{statusLabel ?? bridgeStatusLabel(status)}</span></div>
      </div>
    </header>
    <div className="collection-panel-body login-assistant-body"><section className="collection-card task-card login-assistant-card" aria-labelledby="browser-login-title">
      <div className="collection-card-heading"><MonitorUp size={16} /><span>登录助手</span></div>
      <h2 id="browser-login-title">{copy.heading}</h2>
      <p>{copy.description}</p>
      <ol className="login-steps">{copy.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      {copy.primaryLabel && <button type="button" className="start-collection-button" onClick={onBeginLogin} disabled={disabled}>{copy.primaryLabel}</button>}
      {copy.secondaryLabel && <button type="button" className="secondary-browser-button" onClick={onFocusBrowser} disabled={disabled}>{copy.secondaryLabel}</button>}
      {unavailableNote && <p className="readonly-note">{unavailableNote}</p>}
    </section></div>
  </aside>
}

/** 桌面客户端载体：登录会话留在系统浏览器，需要引导用户切过去。 */
export function desktopLoginCopy(status: string): LoginAssistantCopy {
  return {
    heading: '连接系统浏览器',
    description: '在 Microsoft Edge 中使用现有 Google、Passkey 或 LinkedIn 登录。密码、Cookie 和验证码不会传给 Aivoya。',
    steps: ['安装并启用 Aivoya Edge 扩展', '在 Edge 中人工完成 LinkedIn 登录', '登录成功后自动恢复采集面板'],
    primaryLabel: status === 'UNPAIRED' ? '在 Edge 登录 LinkedIn' : '重新打开 Edge',
    secondaryLabel: '聚焦 Edge',
  }
}

function formatClock(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--:--'
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function stringValue(value: unknown): string | null { return typeof value === 'string' && value.trim() !== '' ? value : null }
function numberValue(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0 }
function formatObservedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间未知'
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
