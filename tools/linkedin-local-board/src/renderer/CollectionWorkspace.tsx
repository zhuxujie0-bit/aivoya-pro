import { ExternalLink, MonitorUp } from 'lucide-react'

import { CollectorPanel, desktopLoginCopy, LoginAssistantPanel, type CollectorController } from '../panel/CollectorPanel'
import type { BoardState } from './board-state'
import { buildWorkbenchView } from './view-model'

function collectorApi(): CollectorController | null {
  const value = (window as Window & { aivoyaLinkedInCollector?: CollectorController }).aivoyaLinkedInCollector
  return value && typeof value.startTask === 'function' ? value : null
}

type BrowserBridgeApi = { beginLogin: () => Promise<unknown>; focusBrowser: () => Promise<unknown> }
function browserBridgeApi(): BrowserBridgeApi | null {
  const value = (window as Window & { aivoyaLinkedInBrowserBridge?: BrowserBridgeApi }).aivoyaLinkedInBrowserBridge
  return value && typeof value.beginLogin === 'function' && typeof value.focusBrowser === 'function' ? value : null
}

export function CollectionWorkspace({ state, onOpenResults, focusLogin = false, onFocusLogin, onExitFocus }: { readonly state: BoardState; readonly onOpenResults: () => void; readonly focusLogin?: boolean; readonly onFocusLogin?: () => void; readonly onExitFocus?: () => void }) {
  const controller = collectorApi()
  const view = buildWorkbenchView(state.runtime as unknown as Record<string, unknown>, { hasController: controller !== null })
  const { bridge, bridgeMode, bridgeAuthenticated, total, progress, recent, statusLabel, operator, needsHuman } = view

  if (bridgeMode && !bridgeAuthenticated) return <BrowserLoginWorkspace bridge={bridge} />

  return <>
    <CollectorPanel state={state} controller={controller} view={view} focusLogin={focusLogin} onFocusLogin={onFocusLogin} onExitFocus={onExitFocus} />
    <section className="workspace" aria-label="LinkedIn 可见浏览器">
      <div className={`automation-bar ${needsHuman ? 'needs-human' : ''}`} role="status" aria-live="polite">
        <span className={`auto-pulse ${needsHuman ? 'paused' : 'waiting'}`} />
        {focusLogin
          ? <><span>请在右侧完成登录或验证</span><small className="focus-operator">{operator}</small></>
          : <span>{needsHuman ? '需要人工处理' : statusLabel} · {operator}</span>}
        <div className="auto-progress"><div className="auto-progress-track"><i style={{ width: `${progress.percent}%` }} /></div><small>{progress.processed}/{total} 位</small></div>
      </div>
      <div className="workspace-body">{bridgeMode ? <ExternalBrowserStage bridge={bridge} /> : <div className="browser-native-slot" aria-label="可见 LinkedIn 浏览器" />}</div>
      <footer className="result-tray"><span>采集结果</span><strong>{recent.length}</strong><small>位候选联系人</small><button type="button" aria-label="采集结果" onClick={onOpenResults}>查看采集结果</button></footer>
    </section>
  </>
}

function BrowserLoginWorkspace({ bridge }: { readonly bridge: Record<string, unknown> }) {
  const api = browserBridgeApi()
  const status = typeof bridge.status === 'string' ? bridge.status : 'UNPAIRED'
  return <>
    <LoginAssistantPanel
      bridge={bridge}
      copy={desktopLoginCopy(status)}
      disabled={!api}
      onBeginLogin={() => void api?.beginLogin()}
      onFocusBrowser={() => void api?.focusBrowser()}
      unavailableNote={api ? undefined : '仅签名桌面应用可发起浏览器配对。'}
    />
    <section className="workspace" aria-label="系统浏览器运行区">
      <div className="automation-bar" role="status" aria-live="polite"><span className="auto-pulse waiting" /><span>{bridgeStatusText(status)}</span></div>
      <div className="workspace-body"><div className="external-browser-stage">
        <MonitorUp size={38} /><h2>LinkedIn 已在 Edge 中打开</h2><p>登录和安全验证全部在系统浏览器中完成。</p>
        <button type="button" onClick={() => void api?.focusBrowser()} disabled={!api}><ExternalLink size={15} />打开或聚焦 Edge</button>
      </div></div>
    </section>
  </>
}

function ExternalBrowserStage({ bridge }: { readonly bridge: Record<string, unknown> }) {
  const api = browserBridgeApi()
  const profileUrl = typeof bridge.profileUrl === 'string' && bridge.profileUrl.trim() !== '' ? bridge.profileUrl : null
  return <div className="external-browser-stage"><MonitorUp size={38} /><h2>系统浏览器已连接</h2><p>{profileUrl ?? '已验证 LinkedIn 登录状态'}</p><button type="button" onClick={() => void api?.focusBrowser()} disabled={!api}><ExternalLink size={15} />聚焦当前 LinkedIn</button></div>
}

function bridgeStatusText(status: string): string {
  return ({ UNPAIRED: '尚未连接', PAIRING: '正在配对', WAITING_FOR_LOGIN: '等待你登录', SECURITY_CHECK: '等待你完成安全验证', UNKNOWN: '页面状态待确认' } as Record<string, string>)[status] ?? '等待连接'
}
