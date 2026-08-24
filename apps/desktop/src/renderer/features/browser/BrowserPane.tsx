import { useCallback, useEffect, useRef, useState } from 'react'
import { Globe2, MapPinned } from 'lucide-react'
import type { SearchPlan } from '@aivoya/contracts'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { AutomationBar, type BrowserUiStatus } from './AutomationBar.js'
import { useBrowserBounds } from './use-browser-bounds.js'
import { ResultsTray } from '../results/ResultsTray.js'
import { LiveResults } from '../results/LiveResults.js'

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

  return <section className="workspace">
    <header className="browser-toolbar">
      <div className="browser-state"><Globe2 size={17} /> {plan ? '安全浏览器已启动' : '浏览器尚未启动'}</div>
      <div className="automation-state"><span /> {statusLine}</div>
    </header>
    {plan ? <>
      <AutomationBar bridge={bridge} status={status} onStatus={setStatus} />
      <div className="workspace-body">
        <LiveResults bridge={bridge} taskId={plan.id} onReview={() => setReviewing(true)} />
        <div ref={browserArea} className="browser-native-slot" aria-label="可见搜索浏览器" />
      </div>
    </> : <div className="browser-placeholder">
      <div className="browser-illustration"><MapPinned size={34} /></div>
      <h2>规划完成后，这里会显示真实浏览器</h2>
      <p>Google / Bing 搜索过程对你完全可见，遇到验证时可随时接管。</p>
    </div>}
    <ResultsTray bridge={bridge} taskId={plan?.id} expanded={reviewing} onExpandedChange={onReviewing} />
  </section>
}
