import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../model.ts'
import { browserStore } from '../storage.ts'
import type { Slots } from './beings.ts'
import { IslandMap, PLAZA } from './islandMap.ts'
import type { MapView } from './islandMap.ts'

const SLOTS_KEY = 'ccc.mapSlots'
const LEGEND = [
  ['work', 'працюють'],
  ['ask', 'питають тебе'],
  ['fail', 'помилка'],
  ['calm', 'відпочивають'],
] as const

let lastFocus: string | null = null

function loadSlots(): Slots {
  try {
    const stored = JSON.parse(browserStore()?.getItem(SLOTS_KEY) ?? '{}') as Slots

    return Object.fromEntries(Object.entries(stored).filter(([, slot]) => Number.isInteger(slot) && slot >= 0))
  } catch {
    return {}
  }
}

function saveSlots(slots: Slots): void {
  try {
    browserStore()?.setItem(SLOTS_KEY, JSON.stringify(slots))
  } catch {
    return
  }
}

type Props = {
  snapshot: Snapshot
  clock: number
  isVisible: boolean
  onOpen: (id: string) => void
  onNewTask: (project: string | null) => void
}

export function IslandScreen({ snapshot, clock, isVisible, onOpen, onNewTask }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const map = useRef<IslandMap | null>(null)
  const open = useRef(onOpen)
  const [view, setView] = useState<MapView | null>(null)

  open.current = onOpen

  useEffect(() => {
    const created = new IslandMap(host.current as HTMLDivElement, {
      slots: loadSlots(),
      focus: lastFocus,
      onSlots: saveSlots,
      onFocus: focus => {
        lastFocus = focus
      },
      onOpen: id => open.current(id),
      onView: setView,
    })

    map.current = created

    return () => {
      map.current = null
      created.dispose()
    }
  }, [])

  useEffect(() => map.current?.update(snapshot, clock), [snapshot, clock])
  useEffect(() => map.current?.setVisible(isVisible), [isVisible])

  const project = view === null || view.focus === PLAZA ? null : view.focus
  const asking = view?.counts.ask ?? 0

  return (
    <div className="map">
      <div className="map-host" ref={host} />
      <div className="map-bar">
        {view !== null && view.focus !== null && (
          <>
            <button type="button" className="map-button" onClick={() => map.current?.go(null)}>
              ‹ Карта
            </button>
            <span className="map-title">{view.title}</span>
          </>
        )}
        {project !== null && (
          <button type="button" className="map-button" onClick={() => onNewTask(project)}>
            + Нова задача
          </button>
        )}
        {asking > 0 && view?.focus !== PLAZA && (
          <button type="button" className="map-button asking" onClick={() => map.current?.go(PLAZA)}>
            Питають тебе: {asking}
          </button>
        )}
      </div>
      <div className="map-legend">
        {LEGEND.map(([tone, label]) => (
          <span key={tone}>
            <i className={`tone-${tone}`} />
            {label}
          </span>
        ))}
        {view !== null && view.hidden.length > 0 && <span title={view.hidden.join(', ')}>не вмістилося проєктів: {view.hidden.length}</span>}
      </div>
      {view?.isEmpty === true && (
        <div className="map-empty">
          <p>Зараз немає жодної відкритої сесії.</p>
          <button type="button" className="map-button" onClick={() => onNewTask(null)}>
            + Нова задача
          </button>
        </div>
      )}
    </div>
  )
}
