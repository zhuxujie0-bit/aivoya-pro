import { createRoot } from 'react-dom/client'

import { App } from './App'
import { useBoardState } from './board-state'
import './styles.css'

export function BoardRenderer() {
  const { state, connection } = useBoardState()
  if (!state) {
    return <main aria-live="polite">{connection === 'error' ? '状态读取失败，正在重试' : '正在连接本地状态'}</main>
  }
  return <App initialState={state} />
}

export function mountRenderer(root: HTMLElement) {
  createRoot(root).render(<BoardRenderer />)
}

const root = document.querySelector<HTMLElement>('#root')

if (root) mountRenderer(root)
