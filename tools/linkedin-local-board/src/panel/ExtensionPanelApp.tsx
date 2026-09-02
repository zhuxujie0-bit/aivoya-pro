import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { buildWorkbenchView } from '../renderer/view-model'
import { CollectorPanel, LoginAssistantPanel, type LoginAssistantCopy } from './CollectorPanel'
import {
  chromeTransport, collectorRuntimePatch, collectorStatusLabel, createCollectorClient, useCollectorState,
  type CollectorClient,
} from './collector-client'
import { IconRail } from './IconRail'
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

export interface ExtensionPanelAppProps {
  /** 面板收起或展开时通知宿主同步页面右移宽度。 */
  readonly onCollapseChange?: (collapsed: boolean) => void
  /** 注入观察实现，便于测试与后续接入后台控制器。 */
  readonly observe?: () => PageObservation
  readonly recheckIntervalMs?: number
  /** 注入采集调度客户端；不传则从扩展运行时取，取不到时面板保持只读。 */
  readonly collector?: CollectorClient | null
  readonly pollIntervalMs?: number
}

/**
 * 浏览器扩展载体的面板根组件。
 *
 * 与桌面客户端共用 IconRail / CollectorPanel / LoginAssistantPanel，
 * 差异只在：右侧不再渲染工作区（右侧就是真实 LinkedIn 页面），
 * 以及多一个收起入口让用户临时看回完整页面。
 */
export function ExtensionPanelApp({
  onCollapseChange,
  observe = observeCurrentPage,
  recheckIntervalMs = RECHECK_INTERVAL_MS,
  collector,
  pollIntervalMs = 1_000,
}: ExtensionPanelAppProps) {
  const [observation, setObservation] = useState<PageObservation>(() => observe())
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString())
  const [collapsed, setCollapsed] = useState(false)
  const [focusLogin, setFocusLogin] = useState(false)

  const refresh = useCallback(() => {
    setObservation(observe())
    setObservedAt(new Date().toISOString())
  }, [observe])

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
    onStart: (targetCount: number) => client.start(targetCount).then(apply),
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

  const railFooter = <button
    type="button"
    className="rail-toggle"
    onClick={toggleCollapsed}
    title={collapsed ? '展开采集面板' : '收起采集面板'}
    aria-label={collapsed ? '展开采集面板' : '收起采集面板'}
    aria-expanded={!collapsed}
  >{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</button>

  return <div className={`panel-shell ${collapsed ? 'collapsed' : ''}`}>
    <IconRail footer={railFooter} />
    {observation.status === 'AUTHENTICATED'
      ? <CollectorPanel
        state={state}
        view={view}
        controller={null}
        liveControls={liveControls}
        liveLog={collectorState.log}
        statusLabelOverride={client ? collectorStatusLabel(collectorState.status) : null}
        eyebrow="领英 · 浏览器扩展"
        focusLogin={focusLogin}
        onFocusLogin={() => setFocusLogin(true)}
        onExitFocus={() => setFocusLogin(false)}
        readonlyNote="采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。"
        // 复用页面已加载的头像，走浏览器缓存，不额外发请求。
        avatarSrc={(account) => account.avatarUrl}
      />
      : <LoginAssistantPanel
        bridge={view.bridge}
        copy={ASSISTANT_COPY[observation.status] ?? ASSISTANT_COPY.UNKNOWN!}
        statusLabel={ASSISTANT_STATUS_LABEL[observation.status]}
        eyebrow="领英 · 浏览器扩展"
        unavailableNote="扩展不会代替你输入账号、点击登录或处理验证码。"
      />}
  </div>
}
