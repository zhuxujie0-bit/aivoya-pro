import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { buildWorkbenchView } from '../renderer/view-model'
import { CollectorPanel, LoginAssistantPanel, type LoginAssistantCopy } from './CollectorPanel'
import {
  chromeTransport, collectorRuntimePatch, collectorStatusLabel, createCollectorClient, useCollectorState,
  type CollectorClient,
} from './collector-client'
import {
  DEFAULT_LAYOUT_MODE, LAYOUT_MODE_LABELS, readLayoutMode, writeLayoutMode, type LayoutMode,
} from './layout-mode'
import { boardStateFromObservation, observeCurrentPage, type AuthStatus, type PageObservation } from './page-observation'

/** 登录态没有路由信号时的兜底复查间隔。用户在页面内完成登录后靠它接上。 */
const RECHECK_INTERVAL_MS = 3_000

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
  /** 面板收起或展开时通知宿主同步页面右移宽度。 */
  readonly onCollapseChange?: (collapsed: boolean) => void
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
}

/**
 * 浏览器扩展载体的面板根组件。
 *
 * 图标栏（找客户/线索池/任务/Facebook/WhatsApp）是桌面客户端的导航概念，
 * 扩展里只有领英一个模块，纯占宽度，已经移除（见任务二）。品牌标识和收起入口
 * 挪进了面板头部；收起后不再落回图标栏，而是留一个贴边的小浮标。
 */
export function ExtensionPanelApp({
  onCollapseChange,
  observe = observeCurrentPage,
  observeAsync,
  recheckIntervalMs = RECHECK_INTERVAL_MS,
  collector,
  pollIntervalMs = 1_000,
  layoutMode: layoutModeProp,
  onLayoutModeChange,
}: ExtensionPanelAppProps) {
  const [observation, setObservation] = useState<PageObservation>(() => (observeAsync ? { status: 'UNKNOWN', profileUrl: null } : observe()))
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString())
  const [collapsed, setCollapsed] = useState(false)
  const [roundSearchLabel, setRoundSearchLabel] = useState<string | null>(null)
  const [internalLayoutMode, setInternalLayoutMode] = useState<LayoutMode>(DEFAULT_LAYOUT_MODE)
  const layoutMode = layoutModeProp ?? internalLayoutMode

  useEffect(() => {
    if (layoutModeProp !== undefined) return
    let alive = true
    void readLayoutMode().then((mode) => { if (alive) setInternalLayoutMode(mode) })
    return () => { alive = false }
  }, [layoutModeProp])

  const changeLayoutMode = useCallback((mode: LayoutMode) => {
    if (onLayoutModeChange) { onLayoutModeChange(mode); return }
    setInternalLayoutMode(mode)
    void writeLayoutMode(mode)
  }, [onLayoutModeChange])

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

  const toggleCollapsed = () => setCollapsed((current) => {
    const next = !current
    onCollapseChange?.(next)
    return next
  })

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
    <button
      type="button"
      className="panel-collapse"
      onClick={toggleCollapsed}
      title="收起采集面板"
      aria-label="收起采集面板"
    ><PanelLeftClose size={16} /></button>
  </div>

  if (collapsed) {
    return <div className="panel-shell collapsed">
      <button
        type="button"
        className="collapsed-tab"
        onClick={toggleCollapsed}
        title="展开采集面板"
        aria-label="展开采集面板"
        aria-expanded={false}
      >
        <span className="collapsed-tab-mark" aria-hidden="true">A</span>
        <PanelLeftOpen size={16} />
      </button>
    </div>
  }

  return <div className="panel-shell">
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
}
