import { Hand, Pause, RotateCcw } from 'lucide-react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'

export type BrowserUiStatus = 'running' | 'paused' | 'needs_user' | 'user_controlled'

export function AutomationBar({
  bridge,
  status,
  onStatus,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly status: BrowserUiStatus
  readonly onStatus: (status: BrowserUiStatus) => void
}) {
  if (status === 'needs_user') return <div className="verification-bar">
    <strong>检测到验证，自动采集已停止</strong>
    <button onClick={() => { void bridge.browser.takeOver(); onStatus('user_controlled') }}><Hand /> 接管浏览器</button>
    <button>跳过此任务</button>
    <button>取消任务</button>
  </div>
  if (status === 'user_controlled') return <div className="automation-bar">
    <span>你正在控制浏览器</span>
    <button onClick={() => { void bridge.browser.returnControl(); onStatus('running') }}><RotateCcw /> 交还给 AI</button>
  </div>
  return <div className="automation-bar">
    <span>{status === 'paused' ? '自动采集已暂停' : '自动采集中，浏览过程完全可见'}</span>
    {status === 'running'
      ? <button onClick={() => { void bridge.browser.pause(); onStatus('paused') }}><Pause /> 暂停</button>
      : <button onClick={() => { void bridge.browser.resume(); onStatus('running') }}><RotateCcw /> 继续</button>}
    <button onClick={() => { void bridge.browser.takeOver(); onStatus('user_controlled') }}><Hand /> 接管</button>
  </div>
}
