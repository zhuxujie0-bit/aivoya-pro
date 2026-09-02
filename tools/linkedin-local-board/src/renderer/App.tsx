import { Building2, Facebook, History, Linkedin, MessageCircle, Search, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { BoardState } from './board-state'
import { CollectionResults } from './CollectionResults'
import { CollectionWorkspace } from './CollectionWorkspace'
import './index.css'

type LinkedInView = 'collector' | 'results' | 'login'

export interface AppProps {
  readonly initialState: BoardState
}

export function App({ initialState }: AppProps) {
  const [view, setView] = useState<LinkedInView>(initialViewFromHash)

  useEffect(() => {
    const onHashChange = () => setView(viewFromHash(window.location.hash))
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  function navigate(nextView: LinkedInView) {
    if (view !== nextView) window.location.hash = `#${nextView}`
  }

  return <main className={`app-shell ${view === 'results' ? 'results-view' : ''}`}>
    <aside className="icon-rail" aria-label="主导航">
      <div className="brand-block"><div className="brand-mark">A</div><span className="brand-name">Aivoya</span></div>
      <nav>
        <button type="button" className="rail-button" title="集成后开放" disabled><Search /><span>找客户</span></button>
        <button type="button" className="rail-button" title="集成后开放" disabled><Building2 /><span>线索池</span></button>
        <button type="button" className="rail-button" title="集成后开放" disabled><History /><span>任务</span></button>
        <button type="button" className="rail-button active" title="领英" aria-current="page"><Linkedin /><span>领英</span></button>
        <button type="button" className="rail-button" title="集成后开放" disabled><Facebook /><span>Facebook</span></button>
        <button type="button" className="rail-button" title="集成后开放" disabled><MessageCircle /><span>WhatsApp</span></button>
      </nav>
      <button type="button" className="rail-button bottom" title="集成后开放" disabled><Settings2 /><span>设置</span></button>
    </aside>
    {view !== 'results'
      ? <section id="collector" className="collector-view"><CollectionWorkspace state={initialState} focusLogin={view === 'login'} onFocusLogin={() => navigate('login')} onExitFocus={() => navigate('collector')} onOpenResults={() => navigate('results')} /></section>
      : <CollectionResults state={initialState} onBack={() => navigate('collector')} />}
  </main>
}

function viewFromHash(hash: string): LinkedInView {
  if (hash === '#login') return 'login'
  return hash === '#results' ? 'results' : 'collector'
}

function initialViewFromHash(): LinkedInView {
  const view = viewFromHash(window.location.hash)
  if (window.location.hash !== '#collector' && window.location.hash !== '#results') {
    window.history.replaceState({}, '', '#collector')
  }
  return view
}
