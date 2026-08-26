import { useCallback, useEffect, useRef, useState } from 'react'
import { ClipboardList, Globe2, Info, Lock, Mail, Plus, ScanSearch } from 'lucide-react'
import type { SearchPlan, SearchSurface } from '@aivoya/contracts'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { AutomationBar, type BrowserUiStatus } from './AutomationBar.js'
import { useBrowserBounds } from './use-browser-bounds.js'
import { ResultsTray } from '../results/ResultsTray.js'
import { LiveResults } from '../results/LiveResults.js'

const surfaceLabels: Record<SearchSurface, string> = {
  google_search: 'Google', bing_search: 'Bing',
  google_maps: 'Google Maps', bing_maps: 'Bing Maps',
  google_lens: 'Google Lens', bing_visual_search: 'Bing 识图',
}

const placeholderTabs = ['Google', 'Bing', 'Google Maps', 'Bing Maps']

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
  const [status, setStatus] = useState<BrowserUiStatus>('running')
  const [reviewing, setReviewing] = useState(reviewOpenByDefault)
  const onReviewing = useCallback((value: boolean) => setReviewing(value), [])
  useBrowserBounds(bridge, browserArea, Boolean(plan) && !reviewing)

  const [automation, setAutomation] = useState<{ status: string; uniqueCandidateCount: number }>()
  useEffect(() => {
    if (!plan) return
    let cancelled = false
    const poll = async () => {
      try {
        const state = await bridge.browser.state() as { automation?: { status: string; uniqueCandidateCount: number } }
        if (!cancelled && state.automation) setAutomation(state.automation)
      } catch { /* 轮询失败下一轮自动恢复 */ }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [bridge, plan])

  const statusLine = !plan ? '等待确认搜索计划'
    : automation?.status === 'running' ? `自动采集中 · 已发现 ${automation.uniqueCandidateCount} 家`
    : automation?.status === 'completed' ? '采集完成，可在左侧审核结果'
    : automation?.status === 'needs_user' ? '需要你完成验证后继续'
    : '等待第一个搜索任务'

  // 内嵌浏览器只有一个 WebContentsView，同一时刻只可能停在一个页面上。
  // 一条检索式一个标签会渲染出 7 个「Google」却只有一个能打开——按渠道去重，
  // 用角标显示该渠道下有几条检索式。
  const tabs = plan
    ? [...new Map(plan.tasks.filter((task) => task.enabled).map((task) => [task.surface, task])).values()]
      .map((task) => ({
        key: task.surface,
        label: surfaceLabels[task.surface] ?? task.surface,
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
      <div className="chrome-address">
        <Lock size={11} />
        <span className={`address-dot ${plan ? (automation?.status === 'running' ? 'live' : 'idle') : 'idle'}`} />
        {statusLine}
      </div>
    </header>
    {plan ? <>
      <AutomationBar bridge={bridge} status={status} onStatus={setStatus} collected={automation?.uniqueCandidateCount ?? 0} target={plan.targetCount} />
      <div className="workspace-body">
        <LiveResults bridge={bridge} taskId={plan.id} />
        <div ref={browserArea} className="browser-native-slot" aria-label="可见搜索浏览器" />
      </div>
    </> : <div className="browser-placeholder">
      <span className="eyebrow">VISIBLE COLLECTION</span>
      <h2>浏览器将在你确认计划后启动</h2>
      <p>Aivoya 将在浏览器中执行搜索并打开企业官网，提取官网上公开的联系方式。整个过程完全可见。</p>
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
