import { Pause, PanelLeftClose, PanelLeftOpen, Play, Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { buildWorkbenchView } from '../renderer/view-model'
import { CollectorPanel, LoginAssistantPanel, type LiveCollectorControls, type LoginAssistantCopy } from './CollectorPanel'
import {
  chromeTransport, collectorRuntimePatch, collectorStatusLabel, createCollectorClient, useCollectorState,
  type CollectorClient, type CollectorStatus,
} from './collector-client'
import { readDetailPanelCollapsed, writeDetailPanelCollapsed } from './detail-panel-state'
import {
  DEFAULT_LAYOUT_MODE, LAYOUT_MODE_LABELS, readLayoutMode, writeLayoutMode, type LayoutMode,
} from './layout-mode'
import { boardStateFromObservation, observeCurrentPage, type AuthStatus, type PageObservation } from './page-observation'

/** 登录态没有路由信号时的兜底复查间隔。用户在页面内完成登录后靠它接上。 */
const RECHECK_INTERVAL_MS = 3_000

/** 窄条上「开始/继续」按钮没有表单可填时使用的默认目标数量，与 CollectorPanel 表单的初始值一致。 */
const RAIL_DEFAULT_TARGET_COUNT = 5

/**
 * 扩展载体的助手文案。用户已经在浏览器里，所以不提 Edge、不提供代打开入口。
 *
 * UNKNOWN 单独成一态：它表示「读不出来」，不是「没登录」。
 * 把它和 LOGIN_REQUIRED 合并会把未知压成否定结论，是明确的禁止项。
 */
const ASSISTANT_COPY: Partial<Record<AuthStatus, LoginAssistantCopy>> = {
  LOGIN_REQUIRED: {
    heading: '等待登录 LinkedIn',
    description: '请在右侧页面用你平时的方式登录。密码、验证码和 Cookie 都不会传给 Aivoya。',
    steps: ['在右侧页面完成 LinkedIn 登录', '登录成功后面板会自动恢复采集工作台'],
  },
  SECURITY_CHECK: {
    heading: '请先完成安全验证',
    description: 'LinkedIn 要求你本人完成安全验证。请在右侧页面按提示处理，处理完面板会自动接上。',
    steps: ['在右侧页面按 LinkedIn 的提示完成验证', '验证通过后面板会自动恢复采集工作台'],
  },
  UNKNOWN: {
    heading: '登录状态待确认',
    description: '当前页面读不出登录状态，这不代表你没有登录。打开领英首页或你的个人主页后即可判定。',
    steps: ['打开 linkedin.com 首页或你的个人主页', '面板会自动重新判定'],
  },
}

const ASSISTANT_STATUS_LABEL: Partial<Record<AuthStatus, string>> = {
  LOGIN_REQUIRED: '等待你登录',
  SECURITY_CHECK: '等待你完成安全验证',
  UNKNOWN: '页面状态待确认',
}

/** 只在真实 LinkedIn 搜索结果页上才回显；其它页面（比如资料页）没有查询参数可读。 */
function captureRoundSearchLabel(win: typeof window = window): string | null {
  try {
    const url = new URL(win.location.href)
    if (!/^\/search\/results\/people\/?/u.test(url.pathname)) return null
    const parts: string[] = []
    const keywords = url.searchParams.get('keywords')
    if (keywords) parts.push(`关键词「${keywords}」`)
    const title = url.searchParams.get('title')
    if (title) parts.push(`职位「${title}」`)
    const geo = url.searchParams.get('geoUrn') ?? url.searchParams.get('location')
    if (geo) parts.push(`地区「${geo}」`)
    return parts.length > 0 ? parts.join(' · ') : '当前候选列表页（未识别到具体关键词）'
  } catch {
    return null
  }
}

export interface ExtensionPanelAppProps {
  /**
   * 详情面板（窄条右侧、可折叠的那部分）折叠状态变化时通知宿主。
   * 载体据此决定要不要重新计算面板宽度/定位（PUSH 模式直接改宽度；
   * OVERLAY 模式要连同锚定定位一起重算，见 extension-entry.tsx）。
   */
  readonly onDetailCollapsedChange?: (collapsed: boolean) => void
  /** 注入观察实现，便于测试与后续接入后台控制器。 */
  readonly observe?: () => PageObservation
  /**
   * 异步观察实现：浏览器原生侧边栏载体不在 LinkedIn 页面文档里，
   * 只能通过消息问活动标签页要登录态，传这个而不是 observe。
   * 两者都传时优先用这个。
   */
  readonly observeAsync?: () => Promise<PageObservation>
  readonly recheckIntervalMs?: number
  /** 注入采集调度客户端；不传则从扩展运行时取，取不到时面板保持只读。 */
  readonly collector?: CollectorClient | null
  readonly pollIntervalMs?: number
  /** 注入布局方案存取，便于测试；不传则读写 chrome.storage.local。 */
  readonly layoutMode?: LayoutMode
  readonly onLayoutModeChange?: (mode: LayoutMode) => void
  /** 注入详情面板折叠偏好，便于测试；不传则读写 chrome.storage.local。 */
  readonly detailCollapsed?: boolean
  /**
   * 空隙不足以放下展开的详情面板时（见 panel-mount.ts 的锚定定位），
   * 载体传 true 强制视觉上收起——不会覆盖、也不会读取用户存的偏好，
   * 空隙恢复后自动回到用户上次的选择。
   */
  readonly forceDetailCollapsed?: boolean
}

/**
 * 浏览器扩展载体的面板根组件。
 *
 * 图标栏（找客户/线索池/任务/Facebook/WhatsApp）是桌面客户端的导航概念，
 * 扩展里只有领英一个模块，纯占宽度，已经移除（见任务二）。
 *
 * 面板拆成左右两栏（见任务三）：
 * - 窄条（.panel-rail）56px 常驻，装品牌标识/收起入口、开始暂停停止、状态圆点、进度数字；
 *   永不隐藏——这就是旧版「收起成 44px 浮标」的替代品，浮标代码已删除。
 * - 详情面板（.panel-detail）装原来的全部卡片，可折叠；折叠偏好记在 chrome.storage.local，
 *   跨页面记住，空隙不足时会被强制收起（但不覆盖这份偏好）。
 */
export function ExtensionPanelApp({
  onDetailCollapsedChange,
  observe = observeCurrentPage,
  observeAsync,
  recheckIntervalMs = RECHECK_INTERVAL_MS,
  collector,
  pollIntervalMs = 1_000,
  layoutMode: layoutModeProp,
  onLayoutModeChange,
  detailCollapsed: detailCollapsedProp,
  forceDetailCollapsed = false,
}: ExtensionPanelAppProps) {
  const [observation, setObservation] = useState<PageObservation>(() => (observeAsync ? { status: 'UNKNOWN', profileUrl: null } : observe()))
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString())
  const [roundSearchLabel, setRoundSearchLabel] = useState<string | null>(null)
  const [internalLayoutMode, setInternalLayoutMode] = useState<LayoutMode>(DEFAULT_LAYOUT_MODE)
  const layoutMode = layoutModeProp ?? internalLayoutMode
  const [internalDetailCollapsed, setInternalDetailCollapsed] = useState(false)
  // 用户的「真实偏好」，不含空隙不足时的强制收起——空隙恢复后要能回到这个值。
  const userDetailCollapsed = detailCollapsedProp ?? internalDetailCollapsed
  const detailCollapsed = forceDetailCollapsed || userDetailCollapsed

  useEffect(() => {
    if (layoutModeProp !== undefined) return
    let alive = true
    void readLayoutMode().then((mode) => { if (alive) setInternalLayoutMode(mode) })
    return () => { alive = false }
  }, [layoutModeProp])

  useEffect(() => {
    if (detailCollapsedProp !== undefined) return
    let alive = true
    void readDetailPanelCollapsed().then((next) => { if (alive) setInternalDetailCollapsed(next) })
    return () => { alive = false }
  }, [detailCollapsedProp])

  const changeLayoutMode = useCallback((mode: LayoutMode) => {
    if (onLayoutModeChange) { onLayoutModeChange(mode); return }
    setInternalLayoutMode(mode)
    void writeLayoutMode(mode)
  }, [onLayoutModeChange])

  const toggleDetailCollapsed = useCallback(() => {
    const next = !userDetailCollapsed
    // 通知是无条件的（载体要据此重算面板宽度/定位）；只有真正受控（传了 detailCollapsed）
    // 时才把状态托管出去，否则内部状态和存储照常更新——这和 onCollapseChange 的旧语义一致，
    // 不能因为传了回调就把「非受控」悄悄变成「受控但没人接」。
    onDetailCollapsedChange?.(next)
    if (detailCollapsedProp !== undefined) return
    setInternalDetailCollapsed(next)
    void writeDetailPanelCollapsed(next)
  }, [userDetailCollapsed, onDetailCollapsedChange, detailCollapsedProp])

  const refresh = useCallback(() => {
    if (observeAsync) {
      void observeAsync().then((next) => {
        setObservation(next)
        setObservedAt(new Date().toISOString())
      })
      return
    }
    setObservation(observe())
    setObservedAt(new Date().toISOString())
  }, [observe, observeAsync])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    const timer = window.setInterval(refresh, recheckIntervalMs)
    return () => window.clearInterval(timer)
  }, [refresh, recheckIntervalMs])

  useEffect(() => {
    const onRouteChange = () => refresh()
    window.addEventListener('aivoya:route-change', onRouteChange)
    return () => window.removeEventListener('aivoya:route-change', onRouteChange)
  }, [refresh])

  // 未显式注入时从扩展运行时取；不在扩展环境（单测、桌面壳）就是 null，面板保持只读。
  const client = useMemo(() => {
    if (collector !== undefined) return collector
    const transport = chromeTransport()
    return transport ? createCollectorClient(transport) : null
  }, [collector])

  const { state: collectorState, apply } = useCollectorState(client, pollIntervalMs)

  const liveControls = useMemo(() => (client ? {
    canStart: collectorState.status !== 'RUNNING' && collectorState.status !== 'PAUSED',
    canPause: collectorState.status === 'RUNNING',
    canResume: collectorState.status === 'PAUSED',
    canStop: collectorState.status === 'RUNNING' || collectorState.status === 'PAUSED',
    onStart: (targetCount: number, keyword: string) => {
      const trimmed = keyword.trim()
      // 填了关键词就是本轮真正要用的搜索条件；此时页面还没跳转，读当前 URL 只会拿到上一轮的旧结果。
      setRoundSearchLabel(trimmed ? `关键词「${trimmed}」（自动搜索）` : captureRoundSearchLabel())
      return client.start(targetCount, trimmed).then(apply)
    },
    onPause: () => client.pause().then(apply),
    onResume: () => client.resume().then(apply),
    onStop: () => client.stop().then(apply),
  } : null), [client, collectorState.status, apply])

  const baseState = boardStateFromObservation(observation, observedAt)
  const runtime = {
    ...(baseState.runtime as unknown as Record<string, unknown>),
    ...collectorRuntimePatch(collectorState),
  }
  const state = { ...baseState, runtime } as typeof baseState
  const view = buildWorkbenchView(runtime, { hasController: false })

  const header = <div className="panel-brand">
    <span className="panel-brand-mark" aria-hidden="true">A</span>
    <span className="panel-brand-name">Aivoya</span>
    <label className="layout-mode-picker">
      <span className="sr-only">布局方案</span>
      <select
        aria-label="布局方案"
        value={layoutMode}
        onChange={(event) => changeLayoutMode(event.target.value as LayoutMode)}
      >
        {(Object.entries(LAYOUT_MODE_LABELS) as Array<[LayoutMode, string]>).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
      </select>
    </label>
  </div>

  // 任务控制只在已登录、真正接入调度器时才可用——未登录时详情面板本来就不渲染
  // 采集条件表单，窄条的开始/暂停/停止也不该在这个状态下变成可点的假入口。
  const canOperate = observation.status === 'AUTHENTICATED'
  const railControls: LiveCollectorControls | null = canOperate ? liveControls : null

  return <div className="panel-shell">
    <PanelRail
      detailCollapsed={detailCollapsed}
      onToggleDetail={toggleDetailCollapsed}
      status={collectorState.status}
      needsHuman={view.needsHuman}
      completed={collectorState.counts.completed}
      target={collectorState.counts.target}
      controls={railControls}
    />
    <div className={`panel-detail${detailCollapsed ? ' is-collapsed' : ''}`} aria-hidden={detailCollapsed} inert={detailCollapsed}>
      {observation.status === 'AUTHENTICATED'
        ? <CollectorPanel
          state={state}
          view={view}
          controller={null}
          liveControls={liveControls}
          liveLog={collectorState.log}
          statusLabelOverride={client ? collectorStatusLabel(collectorState.status) : null}
          eyebrow="领英 · 浏览器扩展"
          headerSlot={header}
          showFocusControls={false}
          roundSearchLabel={roundSearchLabel}
          readonlyNote="采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。"
          // 复用页面已加载的头像，走浏览器缓存，不额外发请求。
          avatarSrc={(account) => account.avatarUrl}
        />
        : <LoginAssistantPanel
          bridge={view.bridge}
          copy={ASSISTANT_COPY[observation.status] ?? ASSISTANT_COPY.UNKNOWN!}
          statusLabel={ASSISTANT_STATUS_LABEL[observation.status]}
          eyebrow="领英 · 浏览器扩展"
          headerSlot={header}
          unavailableNote="扩展不会代替你输入账号、点击登录或处理验证码。"
        />}
    </div>
  </div>
}

interface PanelRailProps {
  readonly detailCollapsed: boolean
  readonly onToggleDetail: () => void
  readonly status: CollectorStatus
  readonly needsHuman: boolean
  readonly completed: number
  readonly target: number
  /** 传 null 表示不可操作（未登录，或调度器没接入）；三个按钮全部禁用。 */
  readonly controls: LiveCollectorControls | null
}

/**
 * 常驻窄条（56px）：品牌标识兼收起/展开入口、开始暂停停止、状态圆点、竖排进度数字。
 * 取代旧版「收起成 44px 浮标」——它本身就是收起态，不需要再整体消失。
 */
function PanelRail({ detailCollapsed, onToggleDetail, status, needsHuman, completed, target, controls }: PanelRailProps) {
  const dot = railStatusDot(status, needsHuman)
  const isPaused = status === 'PAUSED'
  const canPlay = controls !== null && (isPaused ? controls.canResume : controls.canStart)
  // 「快捷」前缀不是审美选择：详情面板里已经有语义相同但可访问名称完全相同的
  // 「开始采集」提交按钮和「暂停/继续/停止」按钮，两组控件会同时出现在无障碍树里，
  // 不加区分 screen.getByRole 会因为「找到多个匹配」直接报错。
  const playLabel = isPaused ? '快捷继续采集' : '快捷开始采集'
  const handlePlay = () => {
    if (!controls) return
    if (isPaused) { void controls.onResume(); return }
    void controls.onStart(RAIL_DEFAULT_TARGET_COUNT, '')
  }

  return <aside className="panel-rail" aria-label="快捷导航">
    <button
      type="button"
      className="rail-brand"
      onClick={onToggleDetail}
      title={detailCollapsed ? '展开详情面板' : '折叠详情面板'}
      aria-label={detailCollapsed ? '展开详情面板' : '折叠详情面板'}
      aria-expanded={!detailCollapsed}
    >
      <span className="rail-brand-mark" aria-hidden="true">A</span>
      {detailCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
    </button>
    <div className="rail-controls">
      <button type="button" className="rail-button" onClick={handlePlay} disabled={!canPlay} title={playLabel} aria-label={playLabel}><Play size={15} /></button>
      <button type="button" className="rail-button" onClick={() => void controls?.onPause()} disabled={!controls?.canPause} title="快捷暂停采集" aria-label="快捷暂停采集"><Pause size={15} /></button>
      <button type="button" className="rail-button rail-button-danger" onClick={() => void controls?.onStop()} disabled={!controls?.canStop} title="快捷停止采集" aria-label="快捷停止采集"><Square size={15} /></button>
    </div>
    <span className={`rail-status-dot ${dot.className}`} role="status" aria-label={dot.label} title={dot.label} />
    <span className="rail-progress" aria-label={`采集进度 ${completed} / ${target}`}>
      <strong>{completed}</strong>
      <em aria-hidden="true">/</em>
      <em>{target}</em>
    </span>
  </aside>
}

/**
 * 蓝=运行中（带脉动）、灰=空闲、琥珀=需人工、红=阻断。
 * BLOCKED 优先于 needsHuman：两者常常同时成立，阻断是更明确的终止态。
 */
function railStatusDot(status: CollectorStatus, needsHuman: boolean): { className: string; label: string } {
  if (status === 'BLOCKED') return { className: 'is-blocked', label: '已阻断，需要人工处理' }
  if (needsHuman) return { className: 'is-needs-human', label: '需要人工处理' }
  if (status === 'RUNNING') return { className: 'is-running', label: '正在采集' }
  return { className: 'is-idle', label: '空闲' }
}
