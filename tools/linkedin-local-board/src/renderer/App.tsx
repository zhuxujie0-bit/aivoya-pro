import { useEffect, useState } from 'react'

import { IconRail } from '../panel/IconRail'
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
    <IconRail />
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
