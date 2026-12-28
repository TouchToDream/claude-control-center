import { useSyncExternalStore } from 'react'
import { askDispatcher, startTasks } from './api.ts'
import type { Attachment, PlannedSession, PlanTicket } from './model.ts'
import { browserStore } from './storage.ts'

export const NEW_TASK = 'new'

const STORAGE_KEY = 'ccc.newTask'

export type TaskCard = PlannedSession & {
  key: string
  isChosen: boolean
  status: 'ready' | 'starting' | 'started' | 'failed'
  startedId: string | null
  error: string | null
}

export type Task = {
  taskId: string
  phase: 'edit' | 'thinking' | 'plan' | 'question'
  text: string
  project: string | null
  attachments: Attachment[]
  answers: { question: string; answer: string }[]
  question: string
  options: string[]
  summary: string
  tickets: PlanTicket[]
  error: string | null
  cards: TaskCard[]
  opening: string | null
}

export function emptyTask(project: string | null = null): Task {
  return {
    taskId: crypto.randomUUID(),
    phase: 'edit',
    text: '',
    project,
    attachments: [],
    answers: [],
    question: '',
    options: [],
    summary: '',
    tickets: [],
    error: null,
    cards: [],
    opening: null,
  }
}

export function restoreTask(raw: string | null): Task {
  try {
    const stored = { ...emptyTask(), ...(JSON.parse(raw ?? '{}') as Partial<Task>) }

    return {
      ...stored,
      phase: stored.phase === 'thinking' ? 'edit' : stored.phase,
      attachments: stored.attachments.filter(item => item.status === 'ready'),
      cards: stored.cards.map(card => (card.status === 'starting' ? { ...card, status: 'ready' } : card)),
      opening: null,
    }
  } catch {
    return emptyTask()
  }
}

function readStored(): string | null {
  try {
    return browserStore()?.getItem(STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

let task: Task | null = null
const listeners = new Set<() => void>()

export function currentTask(): Task {
  task ??= restoreTask(readStored())

  return task
}

export function changeTask(update: Partial<Task> | ((current: Task) => Partial<Task>)): void {
  const current = currentTask()

  task = { ...current, ...(typeof update === 'function' ? update(current) : update) }

  try {
    browserStore()?.setItem(STORAGE_KEY, JSON.stringify(task))
  } catch {}

  listeners.forEach(listener => listener())
}

export function useTask(): Task {
  return useSyncExternalStore(listener => {
    listeners.add(listener)

    return () => listeners.delete(listener)
  }, currentTask)
}

export function openTask(project: string | null): void {
  if (project !== null && currentTask().phase === 'edit') {
    changeTask({ project })
  }
}

export function newCard(session: PlannedSession): TaskCard {
  return { ...session, key: crypto.randomUUID(), isChosen: true, status: 'ready', startedId: null, error: null }
}

export function isLaunchable(card: TaskCard): boolean {
  return card.isChosen && (card.status === 'ready' || card.status === 'failed') && card.project !== '' && card.task.trim() !== ''
}

export async function requestPlan(answers: Task['answers']): Promise<void> {
  const taskId = crypto.randomUUID()
  const { text, project, attachments } = currentTask()
  const isCurrent = () => currentTask().taskId === taskId && currentTask().phase === 'thinking'

  changeTask({ taskId, phase: 'thinking', error: null, answers, cards: [] })

  try {
    const ready = attachments.filter(item => item.status === 'ready').length
    const result = await askDispatcher({ text, project, attachments: ready, answers })

    if (!isCurrent()) {
      return
    }

    if (result.kind === 'question') {
      changeTask({ phase: 'question', question: result.question, options: result.options })
    } else {
      changeTask({
        phase: 'plan',
        summary: result.kind === 'plan' ? result.summary : '',
        tickets: result.tickets,
        error: result.kind === 'manual' ? `${result.message}. Вибери проєкт і скіли сам.` : null,
        cards: result.sessions.map(newCard),
      })
    }
  } catch {
    if (isCurrent()) {
      changeTask({ phase: 'edit', error: 'Сервіс не прийняв задачу' })
    }
  }
}

export function planByHand(): void {
  const { text, project } = currentTask()

  changeTask({
    taskId: crypto.randomUUID(),
    phase: 'plan',
    summary: '',
    tickets: [],
    error: null,
    cards: [newCard({ project: project ?? '', name: '', skills: [], task: text })],
  })
}

function plannedOf({ project, name, skills, task: text }: TaskCard): PlannedSession {
  return { project, name: name.trim(), skills, task: text }
}

export async function launch(): Promise<void> {
  const { taskId, cards, attachments } = currentTask()
  const chosen = cards.filter(isLaunchable)
  const running = cards.filter(card => card.status === 'started')

  if (chosen.length === 0) {
    return
  }

  const settle = (index: Map<string, Partial<TaskCard>>) =>
    changeTask(current =>
      current.taskId === taskId ? { cards: current.cards.map(card => ({ ...card, ...index.get(card.key) })) } : {},
    )

  settle(new Map(chosen.map(card => [card.key, { status: 'starting', error: null }])))

  try {
    const results = await startTasks({
      taskId,
      sessions: chosen.map(plannedOf),
      siblings: running.map(plannedOf),
      attachments: attachments.flatMap(item => (item.status === 'ready' && item.path !== null ? [item.path] : [])),
    })

    settle(
      new Map(
        chosen.map((card, index) => {
          const { id = null, error = null } = results[index] ?? {}

          return [card.key, { status: id === null ? 'failed' : 'started', startedId: id, error }]
        }),
      ),
    )

    if (results.every(result => result.id !== null)) {
      task = emptyTask()
      changeTask({ opening: running[0]?.startedId ?? results[0]?.id ?? null })
    }
  } catch {
    settle(new Map(chosen.map(card => [card.key, { status: 'failed', error: 'Сервіс не прийняв запит' }])))
  }
}
