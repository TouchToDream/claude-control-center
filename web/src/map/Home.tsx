import { lazy, Suspense, useState } from 'react'
import type { Snapshot, TimelineEntry } from '../model.ts'
import { Overview } from '../Overview.tsx'
import { browserStore } from '../storage.ts'
import { loadHomeView, saveHomeView } from './homeView.ts'
import type { HomeView } from './homeView.ts'

const IslandScreen = lazy(() => import('./IslandScreen.tsx').then(module => ({ default: module.IslandScreen })))
const VIEWS: readonly (readonly [HomeView, string])[] = [
  ['list', 'Список'],
  ['map', 'Карта'],
]

type Props = {
  snapshot: Snapshot
  timeline: readonly TimelineEntry[]
  clock: number
  isVisible: boolean
  onOpen: (id: string) => void
  onNewTask: (project: string | null) => void
}

export function Home({ snapshot, timeline, clock, isVisible, onOpen, onNewTask }: Props) {
  const [view, setView] = useState(() => loadHomeView(browserStore()))

  return (
    <div className={`home home-${view}`}>
      <div className="home-switch" role="group" aria-label="Вигляд головного екрана">
        {VIEWS.map(([key, label]) => (
          <button type="button" key={key} aria-pressed={view === key} onClick={() => setView(saveHomeView(browserStore(), key))}>
            {label}
          </button>
        ))}
      </div>
      {view === 'map' ? (
        <Suspense fallback={<div className="loading">Завантаження карти…</div>}>
          <IslandScreen snapshot={snapshot} clock={clock} isVisible={isVisible} onOpen={onOpen} onNewTask={onNewTask} />
        </Suspense>
      ) : (
        <Overview snapshot={snapshot} timeline={timeline} clock={clock} onOpen={onOpen} />
      )}
    </div>
  )
}
