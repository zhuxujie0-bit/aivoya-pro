import { useCallback, useEffect, useRef, useState } from 'react'
import { ClipboardList, Globe2, Info, Lock, Mail, Plus, ScanSearch, ShieldAlert } from 'lucide-react'
import type { SearchPlan, SearchSurface } from '@aivoya/contracts'
import type { AivoyaDesktopBridge, BrowserStateResponse } from '../../../shared/ipc.js'
import { AutomationBar, type BrowserUiStatus } from './AutomationBar.js'
import { collectionFailureText } from './collection-failure.js'
import { useBrowserBounds } from './use-browser-bounds.js'
import { ResultsTray } from '../results/ResultsTray.js'
import { LiveResults } from '../results/LiveResults.js'

const surfaceLabels: Record<SearchSurface, string> = {
  google_search: 'Google', bing_search: 'Bing',
  google_maps: 'Google Maps', bing_maps: 'Bing Maps',
  google_lens: 'Google Lens', bing_visual_search: 'Bing 识图',
}

function surfaceLabel(task: SearchPlan['tasks'][number]): string {
  if (task.surface === 'google_lens' && task.imageAssetIds.length === 0) return 'Google 图片'
  return surfaceLabels[task.surface] ?? task.surface
}

const placeholderTabs = ['Google', 'Bing', 'Google Maps', 'Bing Maps']
type AutomationSnapshot = BrowserStateResponse['automation']

// 「已发现」的数字在空旷区域可能十几分钟不动，光看它像是卡死了。
// 把当前检索式、网格进度、暂存数量都摆出来，一眼能看出它一直在跑。
function runningStatusLine(automation: AutomationSnapshot): string {
  // 富化阶段：runner 已经 completed，但正在逐个打开官网抓邮箱/社媒，往往比搜索还久。
  if (automation.phase === 'enriching') {
    const { done, total, current } = automation.enrich
    return `正在提取联系方式 · ${done}/${total} 家${current ? ` · ${current}` : ''}`
  }
  const parts = [`已发现 ${automation.uniqueCandidateCount} 家`]
  if (automation.taskProgress) parts.push(`检索式 ${automation.taskProgress.index}/${automation.taskProgress.total}`)
  if (automation.cellProgress && automation.cellProgress.total > 1) {
    parts.push(`区域 ${automation.cellProgress.index}/${automation.cellProgress.total}`)
  }
  if (automation.activeQuery) parts.push(`“${automation.activeQuery}”`)
  if (automation.enrich.total > 0) parts.push(`官网提取 ${automation.enrich.done}/${automation.enrich.total}`)
  return `自动采集中 · ${parts.join(' · ')}`
}

export function BrowserPane({
  bridge,
  plan,
  reviewOpenByDefault = false,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly plan?: SearchPlan
  readonly reviewOpenByDefault?: boolean
}) {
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

  const statusLine = !plan ? '等待确认搜索计划'
    : automation?.status === 'failed' ? collectionFailureText(automation.reason)
    : automation?.phase === 'enriching' || automation?.status === 'running' ? runningStatusLine(automation)
    : automation?.cancelled ? '采集已取消；已保存的候选保留在左侧结果中'
    : automation?.status === 'completed' ? '采集完成，可在左侧审核结果'
    : automation?.status === 'needs_user' ? '需要你完成验证后继续'
    : automation?.status === 'paused' ? '自动采集已暂停，点击继续后从当前计划恢复'
    : '等待第一个搜索任务'

  // 内嵌浏览器只有一个 WebContentsView，同一时刻只可能停在一个页面上。
  // 一条检索式一个标签会渲染出 7 个「Google」却只有一个能打开——按渠道去重，
  // 用角标显示该渠道下有几条检索式。
  const tabs = plan
    ? [...new Map(plan.tasks.filter((task) => task.enabled).map((task) => [task.surface, task])).values()]
      .map((task) => ({
        key: task.surface,
        label: surfaceLabel(task),
        queryCount: plan.tasks.filter((item) => item.enabled && item.surface === task.surface).length,
      }))
    : placeholderTabs.map((label) => ({ key: label, label, queryCount: 1 }))

  return <section className={`workspace ${plan ? 'has-browser' : ''}`}>
    <header className="browser-chrome">
      <div className="chrome-tabs" role="tablist" aria-label="采集渠道">
        {tabs.map((tab, index) => <span key={tab.key} role="tab" aria-selected={index === 0} className={`chrome-tab ${index === 0 ? 'active' : ''}`}>
          <Globe2 size={12} /> {tab.label}
          {tab.queryCount > 1 && <em className="chrome-tab-count" title={`${tab.queryCount} 条检索式`}>{tab.queryCount}</em>}
        </span>)}
        <span className="chrome-tab add" aria-hidden="true"><Plus size={12} /></span>
      </div>
      <div className={`chrome-address ${browserFailed ? 'failed' : ''}`}>
        <Lock size={11} />
        <span className={`address-dot ${plan ? (automation?.status === 'running' ? 'live' : browserFailed ? 'failed' : 'idle') : 'idle'}`} />
        {statusLine}
      </div>
    </header>
    {plan ? <>
      <AutomationBar bridge={bridge} status={status} onStatus={setOptimisticStatus} taskId={plan.id}
        onControlError={setControlError}
        collected={automation?.phase === 'enriching' ? automation.enrich.done : (automation?.uniqueCandidateCount ?? 0)}
        target={automation?.phase === 'enriching' ? automation.enrich.total : plan.targetCount}
        {...(automation?.phase === 'enriching' ? { progressLabel: '已提取' } : {})}
        {...(automation?.reason ? { reason: automation.reason } : {})} />
      {controlError && <div className="automation-bar failed" role="alert">
        <span>{controlError}</span>
        <button type="button" onClick={() => setControlError(undefined)}>知道了</button>
      </div>}
      <div className={`workspace-body ${liveResultsCollapsed ? 'live-results-collapsed' : ''}`}>
        <LiveResults
          bridge={bridge}
          taskId={plan.id}
          collapsed={liveResultsCollapsed}
          onCollapsedChange={setLiveResultsCollapsed}
        />
        <div ref={browserArea} className={`browser-native-slot ${browserFailed ? 'failed' : ''}`} aria-label={browserFailed ? '采集失败说明' : '可见搜索浏览器'}>
          {browserFailed && <div className="browser-failure" role="alert">
            <ShieldAlert aria-hidden="true" />
            <strong>无法打开搜索页面</strong>
            <p>{collectionFailureText(automation.reason)}</p>
            <small>完整错误已保存在任务记录中。</small>
          </div>}
        </div>
      </div>
    </> : <div className="browser-placeholder">
      <span className="eyebrow">VISIBLE COLLECTION</span>
      <h2>浏览器将在你确认计划后启动</h2>
      <p>Aivoya 会在右侧可见浏览器执行搜索；命中的企业官网会在后台富化，不会替换你的搜索页面。</p>
      <ol className="launch-steps">
        <li><span className="step-illustration"><ClipboardList size={20} /></span><strong>补全条件</strong><small>完善你的偏好与范围</small></li>
        <li><span className="step-illustration"><ScanSearch size={20} /></span><strong>生成英文关键词</strong><small>基于你的设置生成检索词</small></li>
        <li><span className="step-illustration"><Globe2 size={20} /></span><strong>浏览器搜索</strong><small>在 Google / Bing 中执行</small></li>
        <li><span className="step-illustration"><Mail size={20} /></span><strong>提取官网联系方式</strong><small>采集官网上公开信息</small></li>
      </ol>
      <p className="placeholder-note"><Info size={13} /> 你设置的偏好会影响关键词与搜索范围，建议根据目标精确设置。</p>
    </div>}
    <ResultsTray bridge={bridge} taskId={plan?.id} expanded={reviewing} onExpandedChange={onReviewing} />
  </section>
}
