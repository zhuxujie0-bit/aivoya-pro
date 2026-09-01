import { createRoot } from 'react-dom/client'

import { useBoardState } from './board-state'
import './styles.css'

function BoardRenderer() {
  const { connection } = useBoardState()
  return <main aria-live="polite">{connection === 'error' ? '状态读取失败' : '正在连接本地看板'}</main>
}

const root = document.querySelector('#root')

if (!root) throw new Error('找不到 renderer 根节点')

createRoot(root).render(<BoardRenderer />)
