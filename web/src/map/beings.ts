import type { Ask, SessionView, Snapshot, Unbridged } from '../model.ts'
import { ago, isLive, repoKey } from '../model.ts'
import { isContinued } from '../succession.ts'

export type Pose =
  | 'read' | 'edit' | 'command' | 'think' | 'tests' | 'check'
  | 'question' | 'permission' | 'plan'
  | 'failed' | 'broken' | 'done' | 'chat' | 'sleep' | 'unbridged'

export type Place = 'read' | 'edit' | 'command' | 'tests' | 'hub' | 'rest' | 'plaza'

export type Tone = 'work' | 'ask' | 'fail' | 'calm'

export type Being = {
  id: string
  sessionId: string | null
  continuedFrom: string | null
  project: string
  name: string
  pose: Pose
  hasTool: boolean
  text: string
  progress: number | null
  helpers: number
  group: string | null
  context: number | null
  hasUnread: boolean
  commits: number
  pullRequests: number
  testsEndedAt: number | null
  testsPassed: boolean
}

export type Project = { key: string; name: string }

const PLACES: Record<Pose, Place> = {
  read: 'read', edit: 'edit', command: 'command', think: 'hub', tests: 'tests', check: 'tests',
  question: 'plaza', permission: 'plaza', plan: 'plaza',
  failed: 'tests', broken: 'hub', done: 'rest', chat: 'rest', sleep: 'rest', unbridged: 'rest',
}

const TONES: Record<Pose, Tone> = {
  read: 'work', edit: 'work', command: 'work', think: 'work', tests: 'work', check: 'work',
  question: 'ask', permission: 'ask', plan: 'ask',
  failed: 'fail', broken: 'fail', done: 'calm', chat: 'calm', sleep: 'calm', unbridged: 'calm',
}

const TOOL_POSES: Record<string, Pose> = {
  Read: 'read', Grep: 'read', Glob: 'read', LS: 'read', NotebookRead: 'read', WebFetch: 'read', WebSearch: 'read', Skill: 'read', ToolSearch: 'read',
  Edit: 'edit', Write: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit',
  Bash: 'command', BashOutput: 'command', Monitor: 'command', KillShell: 'command', TaskStop: 'command',
}

const TERMINAL_POSES: Record<string, { pose: Pose; text: string }> = {
  'input needed': { pose: 'question', text: 'питання в терміналі' },
  'permission prompt': { pose: 'permission', text: 'дозвіл у терміналі' },
  'sandbox request': { pose: 'permission', text: 'дозвіл пісочниці в терміналі' },
  'worker request': { pose: 'permission', text: 'запит субагента в терміналі' },
  'goal proposal': { pose: 'plan', text: 'підтвердження мети в терміналі' },
  'exit dialog': { pose: 'question', text: 'підтвердження виходу' },
}

const CHECK_NAMES: Record<string, string> = { lint: 'лінтер', analysis: 'аналіз коду', tests: 'тести' }
const ACTIVE_AGENT = ['pending', 'running', 'waiting']
const QUICK_POSES: readonly Pose[] = ['read', 'edit', 'command', 'think']
const STAY_MS = 5000
const PAUSE_MS = 8000

export const FULL_CONTEXT = 85

export function placeOf(pose: Pose): Place {
  return PLACES[pose]
}

export function toneOf(pose: Pose): Tone {
  return TONES[pose]
}

export function toolPose(tool: string): Pose {
  return TOOL_POSES[tool] ?? (tool.startsWith('mcp__') ? 'read' : 'think')
}

function toolText(tool: string, summary: string): string {
  const verb = { read: 'читає', edit: 'править', command: '$' }[toolPose(tool) as string]

  if (tool.startsWith('mcp__') || verb === undefined) {
    return `${tool.replace(/^mcp__/, '').replaceAll('__', ' › ')} ${summary}`.trim()
  }

  return `${verb} ${summary.replace(/^cd \S+?\s*(?:&&|;|\n)\s*/, '')}`.trim()
}

function lastTouch(session: SessionView): number {
  return Math.max(session.lastUserAt ?? 0, session.lastTurnEndAt ?? 0, session.startedAt)
}

function runProgress(run: SessionView['tests'], now: number): number | null {
  if (run === null) {
    return null
  }

  if (run.progress !== null && run.progress.total > 0) {
    return Math.min(1, run.progress.done / run.progress.total)
  }

  return run.expectedMs === null ? null : Math.min(0.95, (now - run.startedAt) / run.expectedMs)
}

function askState(session: SessionView, asks: readonly Ask[]): { pose: Pose; text: string } {
  const ask = asks.find(candidate => candidate.sessionId === session.id)

  if (ask === undefined) {
    return TERMINAL_POSES[session.waitingFor?.what ?? ''] ?? { pose: 'question', text: 'чекає на тебе в терміналі' }
  }

  const who = ask.agentId === null ? '' : 'субагент: '

  if (ask.kind === 'question') {
    return { pose: 'question', text: `${who}${ask.summary}` }
  }

  return ask.tool === 'ExitPlanMode'
    ? { pose: 'plan', text: `${who}затвердь план` }
    : { pose: 'permission', text: `${who}дозвіл на ${ask.tool}: ${ask.summary}` }
}

export function describe(session: SessionView, asks: readonly Ask[], now: number): { pose: Pose; text: string; progress: number | null } {
  const helpers = session.agents.filter(agent => ACTIVE_AGENT.includes(agent.status)).length
  const crew = helpers === 0 ? '' : ` · субагентів: ${helpers}`
  const age = ago(now - lastTouch(session))
  const plain = (pose: Pose, text: string) => ({ pose, text, progress: null })

  switch (session.status) {
    case 'ask':
      return { ...askState(session, asks), progress: null }
    case 'tests': {
      const counts = session.tests?.progress ?? null
      const text = counts !== null && counts.total > 0 ? `тести ${counts.done}/${counts.total}${counts.failed > 0 ? `, упало ${counts.failed}` : ''}` : 'тести йдуть'

      return { pose: 'tests', text, progress: runProgress(session.tests, now) }
    }
    case 'work':
      if (session.check !== null && session.check.endedAt === null) {
        const name = session.check.tool ?? CHECK_NAMES[session.check.kind ?? 'lint'] ?? 'перевірка'

        return { pose: 'check', text: `перевіряє: ${name}`, progress: runProgress(session.check, now) }
      }

      if (session.runningTool !== null) {
        const { tool, summary } = session.runningTool

        return plain(toolPose(tool), toolText(tool, summary))
      }

      return plain('think', helpers > 0 ? `керує субагентами: ${helpers}` : session.permissionMode === 'plan' ? 'складає план' : 'думає')
    case 'fail':
      return session.turnError ? plain('broken', `хід завершився помилкою · ${age}`) : plain('failed', `тести впали · ${age}`)
    case 'waiting':
      return plain('done', `${session.turnEndReason === 'aborted' ? 'перервано' : 'закінчив'}, чекає на тебе · ${age}${crew}`)
    case 'chat':
      return plain('chat', `розмова з тобою · ${age}${crew}`)
    case 'idle':
      return plain('sleep', `спить · ${age}${crew}`)
    case 'offline':
      return plain('sleep', session.endReason === 'process_gone' ? 'зникла' : 'закрита')
  }
}

export type Steady = { pose: Pose; since: number; toolAt: number }

export function settle(previous: Steady | undefined, being: Pick<Being, 'pose' | 'hasTool'>, now: number): Steady {
  const toolAt = being.hasTool ? now : (previous?.toolAt ?? 0)

  if (previous === undefined || previous.pose === being.pose) {
    return { pose: being.pose, since: previous?.since ?? now, toolAt }
  }

  const areQuick = QUICK_POSES.includes(previous.pose) && QUICK_POSES.includes(being.pose)
  const isShortPause = being.pose === 'think' && !being.hasTool && now - toolAt < PAUSE_MS

  if (areQuick && (now - previous.since < STAY_MS || isShortPause)) {
    return { ...previous, toolAt }
  }

  return { pose: being.pose, since: now, toolAt }
}

function unbridgedProject(entry: Unbridged, roots: readonly string[]): string {
  const inside = roots.filter(root => entry.cwd === root || entry.cwd.startsWith(`${root}/`))

  return inside.sort((left, right) => right.length - left.length)[0] ?? entry.cwd
}

export function beingsOf(snapshot: Snapshot, now: number): { beings: Being[]; projects: Project[] } {
  const unread = new Set((snapshot.alerts ?? []).map(alert => alert.sessionId))
  const live = snapshot.sessions.filter(session => isLive(session) && !isContinued(snapshot.sessions, session.id))
  const projects = new Map<string, string>()

  for (const session of live) {
    projects.set(repoKey(session), session.repoName || (repoKey(session).split('/').at(-1) ?? ''))
  }

  const beings = live.map((session): Being => ({
    ...describe(session, snapshot.asks, now),
    id: session.id,
    sessionId: session.id,
    continuedFrom: session.continuedFrom,
    project: repoKey(session),
    name: session.name,
    hasTool: session.runningTool !== null,
    helpers: session.agents.filter(agent => ACTIVE_AGENT.includes(agent.status)).length,
    group: snapshot.taskGroups?.find(group => group.sessions.some(member => member.id === session.id))?.id ?? null,
    context: session.contextPercent,
    hasUnread: unread.has(session.id),
    commits: session.work.commits,
    pullRequests: session.work.pullRequests.length,
    testsEndedAt: session.tests?.endedAt ?? null,
    testsPassed: session.tests?.failed === false,
  }))

  const roots = [...projects.keys()]

  for (const entry of snapshot.unbridged) {
    const project = unbridgedProject(entry, roots)

    projects.set(project, projects.get(project) ?? project.split('/').at(-1) ?? project)
    beings.push({
      id: `unbridged-${entry.sessionId}`, sessionId: null, continuedFrom: null, project, name: entry.name ?? entry.sessionId.slice(0, 8),
      pose: 'unbridged', hasTool: false, text: 'без мосту: виконай /reload-plugins', progress: null, helpers: 0, group: null, context: null,
      hasUnread: false, commits: 0, pullRequests: 0, testsEndedAt: null, testsPassed: false,
    })
  }

  return { beings, projects: [...projects].map(([key, name]) => ({ key, name })) }
}

export type Slots = Record<string, number>

const WEIGHT: Record<Tone, number> = { ask: 3, fail: 2, work: 2, calm: 1 }

export function byUrgency(projects: readonly Project[], beings: readonly Being[]): string[] {
  const weight = (key: string) => Math.max(0, ...beings.filter(being => being.project === key).map(being => WEIGHT[toneOf(being.pose)]))

  return projects.map(project => project.key).sort((left, right) => weight(right) - weight(left))
}

export function assignSlots(remembered: Slots, keys: readonly string[], near: number, limit: number): Slots {
  const shown = keys.slice(0, limit)
  const room = shown.length <= near ? near : limit
  const taken = new Set<number>()
  const slots: Slots = {}

  for (const key of shown) {
    const slot = remembered[key]

    if (slot !== undefined && slot < room && !taken.has(slot)) {
      slots[key] = slot
      taken.add(slot)
    }
  }

  const reserved = new Set(Object.values(remembered))
  const free = Array.from({ length: room }, (_, slot) => slot).filter(slot => !taken.has(slot))
  const open = [...free.filter(slot => !reserved.has(slot)), ...free.filter(slot => reserved.has(slot))]

  for (const key of shown.filter(candidate => slots[candidate] === undefined)) {
    slots[key] = open.shift() as number
  }

  return slots
}
