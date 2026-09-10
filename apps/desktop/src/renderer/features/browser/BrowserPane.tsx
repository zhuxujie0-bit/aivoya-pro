import { useCallback, useEffect, useRef, useState } from 'react'
import { ClipboardList, Globe2, Info, Lock, Mail, PanelRightClose, Plus, ScanSearch, ShieldAlert } from 'lucide-react'
import type { SearchPlan, SearchSurface } from '@aivoya/contracts'
import type { AivoyaDesktopBridge, BrowserStateResponse } from '../../../shared/ipc.js'
import { AutomationBar, type BrowserUiStatus } from './AutomationBar.js'
import { collectionFailureText } from './collection-failure.js'
import { useBrowserBounds } from './use-browser-bounds.js'
import { ResultsTray } from '../results/ResultsTray.js'
import { LiveResults } from '../results/LiveResults.js'
import { useT } from '../../i18n/use-locale.js'
import type { Translate } from '../../i18n/i18n.js'
import type { MessageKey } from '../../i18n/messages.zh.js'

// 渠道标签一律走 i18n 的 source.* / bp.googleImages（已去品牌），不在组件里硬编码 Google/Bing。
function surfaceLabel(task: SearchPlan['tasks'][number], t: Translate): string {
  if (task.surface === 'google_lens' && task.imageAssetIds.length === 0) return t('bp.googleImages')
  return t(`source.${task.surface}` as MessageKey)
}

// 计划未生成时的占位标签页：给两条网页搜索 + 两条地图的中性名，同样不点名搜索引擎。
const placeholderSurfaces: readonly SearchSurface[] = ['google_search', 'bing_search', 'google_maps', 'bing_maps']
type AutomationSnapshot = BrowserStateResponse['automation']

// 「已发现」的数字在空旷区域可能十几分钟不动，光看它像是卡死了。
// 把当前检索式、网格进度、暂存数量都摆出来，一眼能看出它一直在跑。
function runningStatusLine(automation: AutomationSnapshot, t: Translate): string {
  // 富化阶段：runner 已经 completed，但正在逐个打开官网抓邮箱/社媒，往往比搜索还久。
  if (automation.phase === 'enriching') {
    const { done, total, current } = automation.enrich
    return t('bp.extracting', { done, total, current: current ? ` · ${current}` : '' })
  }
  const parts = [t('bp.found', { n: automation.uniqueCandidateCount })]
  if (automation.taskProgress) parts.push(t('bp.queryProgress', { n: automation.taskProgress.index, total: automation.taskProgress.total }))
  if (automation.cellProgress && automation.cellProgress.total > 1) {
    parts.push(t('bp.cellProgress', { n: automation.cellProgress.index, total: automation.cellProgress.total }))
  }
  if (automation.activeQuery) parts.push(`“${automation.activeQuery}”`)
  if (automation.enrich.total > 0) parts.push(t('bp.sitesProgress', { n: automation.enrich.done, total: automation.enrich.total }))
  return t('bp.collecting', { parts: parts.join(' · ') })
}

export function BrowserPane({
  bridge,
  plan,
  reviewOpenByDefault = false,
  onCollapse,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly plan?: SearchPlan
  readonly reviewOpenByDefault?: boolean
  /** 收起浏览器：父层据此不再渲染本组件（原生视图随之卸载、bounds 归零）。 */
  readonly onCollapse?: () => void
}) {
  const t = useT()
  const browserArea = useRef<HTMLDivElement>(null)
  const pollGeneration = useRef(0)
  // 本地状态只做乐观更新（点了暂停立刻变灰）。真实状态以主进程轮询为准。
  const planId = plan?.id
  const [optimistic, setOptimistic] = useState<{ readonly planId?: string; readonly status: BrowserUiStatus }>({
    ...(planId ? { planId } : {}),
    status: 'running',
  })
  const [reviewing, setReviewing] = useState(reviewOpenByDefault)
  // 面板显示的计划不是编排器当前活动的那个（例如它还在队列里等）。
  const [inactive, setInactive] = useState(false)
  const [controlError, setControlError] = useState<string>()
  const [liveResultsCollapsed, setLiveResultsCollapsed] = useState(false)
  const [automationResult, setAutomationResult] = useState<{
    readonly planId: string
    readonly state: AutomationSnapshot
  }>()
  const automation = automationResult?.planId === planId
    ? automationResult?.state
    : undefined
  const optimisticStatus = optimistic.planId === planId
    ? optimistic.status
    : 'running'
  const setOptimisticStatus = useCallback((status: BrowserUiStatus) => {
    setOptimistic({ ...(planId ? { planId } : {}), status })
  }, [planId])
  const onReviewing = useCallback((value: boolean) => setReviewing(value), [])
  const browserFailed = automation?.status === 'failed'
  useBrowserBounds(bridge, browserArea, Boolean(plan) && !reviewing && !browserFailed, planId)

  useEffect(() => {
    if (!planId) return
    let cancelled = false
    const poll = async () => {
      const generation = ++pollGeneration.current
      try {
        const state = await bridge.browser.state()
        if (cancelled || generation !== pollGeneration.current) return
        const activePlanId = state.automation.activePlanId
        if (activePlanId && activePlanId !== planId) {
          // 别的任务正在跑：这个面板没有属于自己的真实状态。
          // 以前只是清空 automation，状态就落到硬编码为 'running' 的乐观值上，
          // 于是面板给一个非活动计划画出「采集中」的控制条——每次点击都会被主进程
          // 以 COLLECTION_PLAN_STALE 拒绝，而且被静默吞掉。
          setAutomationResult(undefined)
          setInactive(true)
          return
        }
        setInactive(false)
        setAutomationResult({ planId, state: state.automation })
      } catch { /* 轮询失败下一轮自动恢复 */ }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2_000)
    return () => { cancelled = true; pollGeneration.current += 1; window.clearInterval(timer) }
  }, [bridge, planId])

  const status: BrowserUiStatus = automation?.userControlled ? 'user_controlled'
    : automation?.cancelled ? 'cancelled'
    : automation?.status === 'failed' ? 'failed'
    : automation?.status === 'paused' ? 'paused'
    : automation?.status === 'needs_user' ? 'needs_user'
    // 富化阶段 runner 状态已是 completed，但活还没干完——不能显示「采集已结束」。
    : automation?.phase === 'enriching' ? 'running'
    : automation?.status === 'running' ? 'running'
    : automation?.status === 'completed' ? 'completed'
    // 活动任务是别人：这个面板没有可操作的运行状态，不能假装在跑。
    : inactive ? 'inactive'
    // 'idle' 既可能是「还没开始」也可能是「已暂停」，这一步交给本地乐观状态判断。
    : optimisticStatus

  const statusLine = !plan ? t('bp.waitPlan')
    : automation?.status === 'failed' ? collectionFailureText(automation.reason, t)
    : automation?.phase === 'enriching' || automation?.status === 'running' ? runningStatusLine(automation, t)
    : automation?.cancelled ? t('bp.cancelled')
    : automation?.status === 'completed' ? t('bp.completed')
    : automation?.status === 'needs_user' ? t('bp.needsUser')
    : automation?.status === 'paused' ? t('bp.paused')
    : t('bp.waitFirst')

  // 内嵌浏览器只有一个 WebContentsView，同一时刻只可能停在一个页面上。
  // 一条检索式一个标签会渲染出 7 个「Google」却只有一个能打开——按渠道去重，
  // 用角标显示该渠道下有几条检索式。
  const tabs = plan
    ? [...new Map(plan.tasks.filter((task) => task.enabled).map((task) => [task.surface, task])).values()]
      .map((task) => ({
        key: task.surface,
        label: surfaceLabel(task, t),
        queryCount: plan.tasks.filter((item) => item.enabled && item.surface === task.surface).length,
      }))
    : placeholderSurfaces.map((surface) => ({ key: surface, label: t(`source.${surface}` as MessageKey), queryCount: 1 }))

  return <section className={`workspace ${plan ? 'has-browser' : ''}`}>
    <header className="browser-chrome">
      <div className="chrome-tabs" role="tablist" aria-label={t('bp.channels')}>
        {tabs.map((tab, index) => <span key={tab.key} role="tab" aria-selected={index === 0} className={`chrome-tab ${index === 0 ? 'active' : ''}`}>
          <Globe2 size={12} /> {tab.label}
          {tab.queryCount > 1 && <em className="chrome-tab-count" title={t('bp.queryCount', { n: tab.queryCount })}>{tab.queryCount}</em>}
        </span>)}
        <span className="chrome-tab add" aria-hidden="true"><Plus size={12} /></span>
      </div>
      <div className={`chrome-address ${browserFailed ? 'failed' : ''}`}>
        <Lock size={11} />
        <span className={`address-dot ${plan ? (automation?.status === 'running' ? 'live' : browserFailed ? 'failed' : 'idle') : 'idle'}`} />
        {statusLine}
      </div>
      {onCollapse && <button type="button" className="chrome-collapse" onClick={onCollapse} title={t('shell.collapseBrowser')} aria-label={t('shell.collapseBrowser')}>
        <PanelRightClose size={15} />
      </button>}
    </header>
    {plan ? <>
      <AutomationBar bridge={bridge} status={status} onStatus={setOptimisticStatus} taskId={plan.id}
        onControlError={setControlError}
        collected={automation?.phase === 'enriching' ? automation.enrich.done : (automation?.uniqueCandidateCount ?? 0)}
        target={automation?.phase === 'enriching' ? automation.enrich.total : plan.targetCount}
        {...(automation?.phase === 'enriching' ? { progressLabel: t('bp.extracted') } : {})}
        {...(automation?.reason ? { reason: automation.reason } : {})} />
      {controlError && <div className="automation-bar failed" role="alert">
        <span>{controlError}</span>
        <button type="button" onClick={() => setControlError(undefined)}>{t('bp.gotIt')}</button>
      </div>}
      <div className={`workspace-body ${liveResultsCollapsed ? 'live-results-collapsed' : ''}`}>
        <LiveResults
          bridge={bridge}
          taskId={plan.id}
          collapsed={liveResultsCollapsed}
          onCollapsedChange={setLiveResultsCollapsed}
        />
        <div ref={browserArea} className={`browser-native-slot ${browserFailed ? 'failed' : ''}`} aria-label={browserFailed ? t('bp.failureLabel') : t('bp.visibleBrowser')}>
          {browserFailed && <div className="browser-failure" role="alert">
            <ShieldAlert aria-hidden="true" />
            <strong>{t('bp.cannotOpen')}</strong>
            <p>{collectionFailureText(automation.reason, t)}</p>
            <small>{t('bp.errorSaved')}</small>
          </div>}
        </div>
      </div>
    </> : <div className="browser-placeholder">
      <span className="eyebrow">VISIBLE COLLECTION</span>
      <h2>{t('bp.willStart')}</h2>
      <p>{t('bp.willStartDesc')}</p>
      <ol className="launch-steps">
        <li><span className="step-illustration"><ClipboardList size={20} /></span><strong>{t('bp.step1')}</strong><small>{t('bp.step1s')}</small></li>
        <li><span className="step-illustration"><ScanSearch size={20} /></span><strong>{t('bp.step2')}</strong><small>{t('bp.step2s')}</small></li>
        <li><span className="step-illustration"><Globe2 size={20} /></span><strong>{t('bp.step3')}</strong><small>{t('bp.step3s')}</small></li>
        <li><span className="step-illustration"><Mail size={20} /></span><strong>{t('bp.step4')}</strong><small>{t('bp.step4s')}</small></li>
      </ol>
      <p className="placeholder-note"><Info size={13} /> {t('bp.note')}</p>
    </div>}
    <ResultsTray bridge={bridge} taskId={plan?.id} expanded={reviewing} onExpandedChange={onReviewing} />
  </section>
}
