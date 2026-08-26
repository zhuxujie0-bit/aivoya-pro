import { Hand, Pause, RotateCcw, ShieldAlert } from 'lucide-react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'

export type BrowserUiStatus = 'running' | 'paused' | 'needs_user' | 'user_controlled'

export function AutomationBar({
  bridge,
  status,
  onStatus,
  collected = 0,
  target = 0,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly status: BrowserUiStatus
  readonly onStatus: (status: BrowserUiStatus) => void
  readonly collected?: number
  readonly target?: number
}) {
  if (status === 'needs_user') return <div className="verification-bar">
    <ShieldAlert size={15} />
    <strong>检测到验证，自动采集已停止</strong>
    <button onClick={() => { void bridge.browser.takeOver(); onStatus('user_controlled') }}><Hand /> 接管浏览器</button>
    <button>跳过此任务</button>
    <button>取消任务</button>
  </div>
  if (status === 'user_controlled') return <div className="automation-bar user-controlled">
    <span className="auto-pulse user" />
    <span>你正在控制浏览器</span>
    <button onClick={() => { void bridge.browser.returnControl(); onStatus('running') }}><RotateCcw /> 交还给 AI</button>
  </div>
  const percent = target > 0 ? Math.min(100, Math.round((collected / target) * 100)) : 0
  return <div className="automation-bar">
    <span className={`auto-pulse ${status}`} />
    <span>{status === 'paused' ? '自动采集已暂停' : '自动采集中，浏览过程完全可见'}</span>
    {target > 0 && <div className="auto-progress" aria-label={`采集进度 ${collected}/${target} 家`}>
      <div className="auto-progress-track"><i style={{ width: `${percent}%` }} /></div>
      <small>{collected}/{target} 家</small>
    </div>}
    {status === 'running'
      ? <button onClick={() => { void bridge.browser.pause(); onStatus('paused') }}><Pause /> 暂停</button>
      : <button onClick={() => { void bridge.browser.resume(); onStatus('running') }}><RotateCcw /> 继续</button>}
    <button onClick={() => { void bridge.browser.takeOver(); onStatus('user_controlled') }}><Hand /> 接管</button>
  </div>
}
