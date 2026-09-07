import { ArrowLeftToLine, ExternalLink, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { buildWorkbenchView } from '../renderer/view-model'
import { CollectorPanel, LoginAssistantPanel, type LoginAssistantCopy } from './CollectorPanel'
import {
  chromeTransport, collectorRuntimePatch, collectorStatusLabel, createCollectorClient, useCollectorState,
  type CollectorClient,
} from './collector-client'
import { readDetailPanelCollapsed, writeDetailPanelCollapsed } from './detail-panel-state'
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
  /**
   * 详情面板（窄条右侧、可折叠的那部分）折叠状态变化时通知宿主。
   * 载体据此决定要不要重新计算面板宽度/定位（见 extension-entry.tsx 的锚定重算）。
   */
  readonly onDetailCollapsedChange?: (collapsed: boolean) => void
  /** 注入观察实现，便于测试与后续接入后台控制器。 */
  readonly observe?: () => PageObservation
  /**
   * 异步观察实现：独立弹窗载体不在 LinkedIn 页面文档里，
   * 只能通过消息问活动标签页要登录态，传这个而不是 observe。
   * 两者都传时优先用这个。
   */
  readonly observeAsync?: () => Promise<PageObservation>
  readonly recheckIntervalMs?: number
  /** 注入采集调度客户端；不传则从扩展运行时取，取不到时面板保持只读。 */
  readonly collector?: CollectorClient | null
  readonly pollIntervalMs?: number
  /** 注入详情面板折叠偏好，便于测试；不传则读写 chrome.storage.local。 */
  readonly detailCollapsed?: boolean
  /**
   * 空隙不足以放下展开的详情面板时（见 panel-mount.ts 的锚定定位），
   * 载体传 true 强制视觉上收起——不会覆盖、也不会读取用户存的偏好，
   * 空隙恢复后自动回到用户上次的选择。
   */
  readonly forceDetailCollapsed?: boolean
  /**
   * 传了就在头部渲染「弹出到独立窗口」按钮：页面内面板载体（extension-entry.tsx）用它
   * 把面板换到独立弹窗窗口。与 onRetract 互斥——同一时刻只会有一个宿主，
   * 不会两个按钮同时出现。
   */
  readonly onPopout?: () => void
  /**
   * 传了就在头部渲染「收回到页面」按钮：独立弹窗载体（sidepanel-entry.tsx）用它
   * 把面板收回 LinkedIn 页面内。
   */
  readonly onRetract?: () => void
}

/**
 * 浏览器扩展载体的面板根组件。
 *
 * 图标栏（找客户/线索池/任务/Facebook/WhatsApp）是桌面客户端的导航概念，
 * 扩展里只有领英一个模块，纯占宽度，已经移除。
 *
 * 只保留一块详情框（铭哥反馈「窄条多余，只留右边那一条」后的修正）：常驻的
 * 图标窄条（.panel-rail，曾经的开始/暂停/停止 + 状态圆点 + 竖排进度）已经整体删除——
 * 那些能力本来就在详情面板自己的卡片里（采集条件表单的「开始采集」、任务控制卡的
 * 「暂停/继续/停止」、任务状态卡的状态徽标与进度条），删掉窄条不丢任何控制能力。
 * 折叠入口挪到面板头部（见 `header` 里的收起按钮）；折叠后不再是一条 56px 的常驻窄条，
 * 而是贴内容区左缘的一个小把手（不超过 32px，见 panel.css 的 .panel-handle），
 * 点它展开。折叠偏好记在 chrome.storage.local，跨页面记住，空隙不足时会被强制收起
 * （但不覆盖这份偏好——空隙恢复后自动回到用户上次的选择）。
 */
export function ExtensionPanelApp({
  onDetailCollapsedChange,
  observe = observeCurrentPage,
  observeAsync,
  recheckIntervalMs = RECHECK_INTERVAL_MS,
  collector,
  pollIntervalMs = 1_000,
  detailCollapsed: detailCollapsedProp,
  forceDetailCollapsed = false,
  onPopout,
  onRetract,
}: ExtensionPanelAppProps) {
  const [observation, setObservation] = useState<PageObservation>(() => (observeAsync ? { status: 'UNKNOWN', profileUrl: null } : observe()))
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString())
  const [roundSearchLabel, setRoundSearchLabel] = useState<string | null>(null)
  const [internalDetailCollapsed, setInternalDetailCollapsed] = useState(false)
  // 用户的「真实偏好」，不含空隙不足时的强制收起——空隙恢复后要能回到这个值。
  const userDetailCollapsed = detailCollapsedProp ?? internalDetailCollapsed
  const detailCollapsed = forceDetailCollapsed || userDetailCollapsed

  useEffect(() => {
    if (detailCollapsedProp !== undefined) return
    let alive = true
    void readDetailPanelCollapsed().then((next) => { if (alive) setInternalDetailCollapsed(next) })
    return () => { alive = false }
  }, [detailCollapsedProp])

  const toggleDetailCollapsed = useCallback(() => {
    // 真机实锤过的 bug：这里原来翻的是 userDetailCollapsed（不含强制态的原始偏好）。
    // 空隙不足强制折叠时，原始偏好其实还是「未折叠」（false），点击把手时
    // `!userDetailCollapsed` 算出来是 true——把偏好写反成「折叠」，而 detailCollapsed
    // 本来就已经是 true（强制态 || true 还是 true），视觉上纹丝不动，把手变成死按钮，
    // 还顺带把用户偏好污染成错的。翻的必须是「用户现在实际看到的状态」（detailCollapsed，
    // 含强制态）——点击展开永远意味着「我现在就要看」，用户显式动作优先于自动判定。
    const next = !detailCollapsed
    // 通知是无条件的（载体据此重算面板宽度/定位，并会用最新的偏好立即重新测一次真实几何——
    // 空隙如果真的够，强制折叠会在这次重算里同步解除，不用等 resize）。只有真正受控
    // （传了 detailCollapsed）时才把状态托管出去，否则内部状态和存储照常更新——这和
    // onCollapseChange 的旧语义一致，不能因为传了回调就把「非受控」悄悄变成「受控但没人接」。
    onDetailCollapsedChange?.(next)
    if (detailCollapsedProp !== undefined) return
    setInternalDetailCollapsed(next)
    void writeDetailPanelCollapsed(next)
  }, [detailCollapsed, onDetailCollapsedChange, detailCollapsedProp])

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
  const searchEchoLabel = formatSearchEcho(collectorState) ?? roundSearchLabel

  const header = <div className="panel-brand">
    <span className="panel-brand-mark" aria-hidden="true">A</span>
    <span className="panel-brand-name">Aivoya</span>
    <div className="panel-header-actions">
      {/* 独立弹窗降级为「弹出/收回」一对可达按钮：onPopout 只在页面内面板载体上传，
          onRetract 只在独立弹窗载体上传，两者互斥，不会同时出现。 */}
      {onPopout && <button
        type="button"
        className="panel-popout-button"
        onClick={onPopout}
        title="弹出到独立窗口"
        aria-label="弹出到独立窗口"
      >
        <ExternalLink size={14} />
      </button>}
      {onRetract && <button
        type="button"
        className="panel-popout-button"
        onClick={onRetract}
        title="收回到页面"
        aria-label="收回到页面"
      >
        <ArrowLeftToLine size={14} />
      </button>}
      {!detailCollapsed && <button
          type="button"
          className="panel-collapse-button"
          onClick={toggleDetailCollapsed}
          title="折叠详情面板"
          aria-label="折叠详情面板"
          aria-expanded={!detailCollapsed}
        >
          <PanelLeftClose size={14} />
        </button>}
    </div>
  </div>

  return <div className="panel-shell">
    {/* 顶栏放在 panel-detail 外面：折叠详情时白色延伸区仍然贯穿面板，品牌和弹出
        按钮不消失；折叠态只把详情内容收起，下面的小把手负责重新展开。 */}
    <div className="panel-topbar">{header}</div>
    {/* 真机截图确认过：14px 图标贴在把手正中，白底衬托下视觉存在感约等于零，
        用户会以为面板整个消失了。放大图标 + 加一行竖排小字，两者都是可点区域
        的一部分（父按钮本身就是点击目标，不需要分别绑事件）。 */}
    <div className="panel-content-row">
      {detailCollapsed && <button
        type="button"
        className="panel-handle"
        onClick={toggleDetailCollapsed}
        title="展开详情面板"
        aria-label="展开详情面板"
      >
        <PanelLeftOpen size={18} />
        <span className="panel-handle-label" aria-hidden="true">展<br />开</span>
      </button>}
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
          showFocusControls={false}
          roundSearchLabel={searchEchoLabel}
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
    </div>
  </div>
}

function formatSearchEcho(state: ReturnType<typeof useCollectorState>['state']): string | null {
  if (!state.searchIntent && state.searchRounds.length === 0) return null
  const rounds = state.searchRounds
    .filter((round) => round.query)
    .map((round) => `「${round.query}」读到 ${round.cardsRead} 张卡 · 采到 ${round.collected} 个`)
  const sources = state.searchIntent?.activeSources ?? []
  const sourceLabel = sources.length > 0 ? `检索扩展 ${state.searchIntent?.activeSourceCount ?? sources.length} 路（${sources.join('、')}）` : null
  const degraded = state.searchIntent?.degraded ? '模型变体未生效，原词与真实结果反馈继续' : null
  return [...(sourceLabel ? [sourceLabel] : []), ...(degraded ? [degraded] : []), ...rounds].join('；') || null
}
