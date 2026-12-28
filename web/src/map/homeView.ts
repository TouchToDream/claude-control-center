import type { KeyValueStore } from '../drafts.ts'

const KEY = 'ccc.homeView'

export type HomeView = 'list' | 'map'

export function loadHomeView(store: KeyValueStore | null): HomeView {
  try {
    return store?.getItem(KEY) === 'map' ? 'map' : 'list'
  } catch {
    return 'list'
  }
}

export function saveHomeView(store: KeyValueStore | null, view: HomeView): HomeView {
  try {
    store?.setItem(KEY, view)
  } catch {
    return view
  }

  return view
}
