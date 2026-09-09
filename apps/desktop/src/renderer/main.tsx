import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import './index.css'

// 根级错误兜底：此前渲染进程没有 ErrorBoundary，任一渲染/生命周期抛错都会让 React
// 卸载整棵树 → 整窗全白（连左侧栏都没了），且终端看不到原因。这里把错误显示在界面上，
// 并 console.error（经主进程 console-message 转发到 stdout）。
class RootErrorBoundary extends Component<{ readonly children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[renderer] uncaught error:', error.message, error.stack, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.error) {
      return <div role="alert" style={{ padding: 24, font: '12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace', color: '#7a1f1f', whiteSpace: 'pre-wrap', overflow: 'auto', height: '100%' }}>
        <strong style={{ fontSize: 14 }}>界面出错了（已捕获，未崩溃）</strong>{'\n\n'}
        {this.state.error.message}{'\n\n'}
        {this.state.error.stack}
      </div>
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><RootErrorBoundary><App /></RootErrorBoundary></StrictMode>,
)
