import type { KeyValueStore } from './drafts.ts'

const KEY = 'ccc.collapsedProjects'

export function loadCollapsed(store: KeyValueStore | null): string[] {
  try {
    const stored = JSON.parse(store?.getItem(KEY) ?? '[]') as unknown

    return Array.isArray(stored) ? stored.filter(key => typeof key === 'string') : []
  } catch {
    return []
  }
}

export function toggleCollapsed(store: KeyValueStore | null, current: readonly string[], key: string): string[] {
  const next = current.includes(key) ? current.filter(other => other !== key) : [...current, key]

  try {
    store?.setItem(KEY, JSON.stringify(next))
  } catch {
    return next
  }

  return next
}
