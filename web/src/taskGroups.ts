import type { TaskGroup } from './model.ts'
import { latestOf } from './succession.ts'

type Known = { id: string; name: string; continuedFrom?: string | null }

export function findStarted(sessions: readonly Known[], shortId: string): string | null {
  const session = sessions.find(candidate => candidate.id.startsWith(shortId))

  return session === undefined ? null : latestOf(sessions, session.id)
}

export function siblingsOf(
  groups: readonly TaskGroup[],
  sessions: readonly Known[],
  sessionId: string,
): { id: string; name: string }[] {
  const resolved = groups.map(group =>
    group.sessions.flatMap(member => {
      const id = findStarted(sessions, member.id)
      const session = sessions.find(candidate => candidate.id === id)

      return session === undefined ? [] : [{ id: session.id, name: session.name }]
    }),
  )

  return resolved.find(members => members.some(member => member.id === sessionId))?.filter(member => member.id !== sessionId) ?? []
}
