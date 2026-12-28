import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import { resumeBackgroundSession, startBackgroundSession, stopBackgroundSession } from './background.ts'
import type { BackgroundResult } from './background.ts'
import { MAC_EVENTS, MacAlerts } from './alerts.ts'
import type { Alert, MacEvent, Viewing } from './alerts.ts'
import { parseButtons } from './buttons.ts'
import type { QuickButton } from './buttons.ts'
import {
  askClaude,
  describeProject,
  dispatch,
  EMPTY_SETTINGS,
  firstPrompt,
  NAME_LIMIT as TASK_NAME_LIMIT,
  parseSettings,
  SESSION_LIMIT,
  TASK_LIMIT,
} from './dispatcher.ts'
import type { Ask as AskDispatcher, CatalogProject, DispatcherSettings, PlannedSession } from './dispatcher.ts'
import { findProjects, readProject, resolveProject } from './projects.ts'
import { absolutePath, isSafePath, openInIde, readDiff } from './changes.ts'
import { checkVerdict, commandPatterns, describeCheck, parseCheckProgress, toolName } from './checks.ts'
import { applyCheckProgress, applyEvents, applyTestProgress, dismissRun, finishRun } from './ingest.ts'
import { EXIT_DIALOG, OPEN_DIALOG, TERMINAL_WAITS } from './events.ts'
import { Notifier, NOTIFY_EVENTS } from './notifier.ts'
import type { NotifyEvent } from './notifier.ts'
import { permissionAsk, permissionDecision } from './permission.ts'
import type { PermissionInput } from './permission.ts'
import { parseTestOutput } from './progress.ts'
import { readRegistry } from './registry.ts'
import type { RegistryEntry } from './registry.ts'
import { isTokenFormat } from './secrets.ts'
import type { Secrets } from './secrets.ts'
import { homeDirectory } from './settings.ts'
import { computeStage, computeStatus } from './status.ts'
import type { Store } from './store.ts'
import { createTelegramApi, TelegramError } from './telegram.ts'
import type { TelegramApi } from './telegram.ts'
import { readJiraTicket } from './tickets.ts'
import type { ReadTicket } from './tickets.ts'
import { findOutputFile, outputTarget, readOutput } from './testWatch.ts'
import { mediaType, pruneUploads, saveUpload, UPLOAD_LIMIT, uploadPath } from './uploads.ts'
import type {
  Ask,
  ModEvent,
  OutboxItem,
  RateLimit,
  Row,
  SessionState,
  Settings,
  TestRun,
} from './types.ts'

const COOKIE = 'ccc_key'
const MOD_BODY_LIMIT = 8 * 1024 * 1024
const PANEL_BODY_LIMIT = 256 * 1024
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000
const CLEAR_FOLLOW_MS = 2 * 60 * 1000
const BACKGROUND_LIMIT_MS = 2 * 60 * 60 * 1000
const TAIL_LINES = 40
const LONG_POLL_LIMIT_MS = 28_000
const NAME_LIMIT = 80
const EXIT_COMMAND = '/exit'
const MODEL_CHOICES: readonly (string | null)[] = [null, 'fable', 'opus', 'sonnet', 'haiku']
const EFFORT_CHOICES: readonly (string | null)[] = [null, 'low', 'medium', 'high', 'xhigh', 'max']
const TICK_MS = 1000
const ANSWER_LIMIT = 5
const NEW_TASK_FOLDER = 'new-task'
const CLIENT_BACKLOG_LIMIT = 8 * 1024 * 1024
const PERMISSION_GRACE_MS = 3000
const DONE_MINUTES_LIMIT = 240

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

const CSP = [
  "default-src 'self'",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ')

type Waiter = (ask: Ask) => void

type TaskGroup = { id: string; at: number; sessions: { id: string; name: string }[] }

function parsePlanned(input: unknown): PlannedSession[] | null {
  if (!Array.isArray(input) || input.length > SESSION_LIMIT) {
    return null
  }

  const sessions = input.map(item => ({
    project: String(item?.project ?? ''),
    name: String(item?.name ?? '').replace(/\s+/g, ' ').trim().replace(/^-+/, ''),
    skills: (Array.isArray(item?.skills) ? item.skills : []).map(String),
    task: String(item?.task ?? '').trim(),
  }))
  const isValid = sessions.every(
    session =>
      session.task !== '' &&
      session.task.length <= TASK_LIMIT &&
      session.name.length <= TASK_NAME_LIMIT &&
      session.skills.every((skill: string) => /^[\p{L}\p{N}:._-]{1,100}$/u.test(skill)),
  )

  return isValid ? sessions : null
}

export type AppOptions = {
  store: Store
  settings: Settings
  webRoot: string
  registry?: () => RegistryEntry[]
  resume?: (cwd: string, sessionId: string) => Promise<BackgroundResult>
  stop?: (cwd: string, sessionId: string) => Promise<BackgroundResult>
  start?: (cwd: string, prompt: string, modDir: string | null, name: string) => Promise<BackgroundResult>
  askDispatcher?: AskDispatcher
  readTicket?: ReadTicket
  projects?: (roots: readonly string[]) => string[]
  pin: (sessionId: string, isPinned: boolean) => boolean
  clientBacklogLimit?: number
  telegram?: TelegramApi
  secrets: Secrets
  openFile?: (terminal: string | null, path: string, line: number | null) => Promise<boolean>
  now?: () => number
  uploadsRoot?: string
  uploadLimit?: number
}

export type App = {
  server: Server
  listen: () => Promise<number>
  close: () => Promise<void>
}

export function createApp(options: AppOptions): App {
  const { store, settings, webRoot } = options
  const now = options.now ?? Date.now
  const registry = options.registry ?? (() => readRegistry())
  const resume = options.resume ?? resumeBackgroundSession
  const stopBackground = options.stop ?? stopBackgroundSession
  const startBackground = options.start ?? startBackgroundSession
  const askDispatcher = options.askDispatcher ?? askClaude
  const readTicket = options.readTicket ?? readJiraTicket
  const listProjects = options.projects ?? findProjects
  const { pin } = options
  const clientBacklogLimit = options.clientBacklogLimit ?? CLIENT_BACKLOG_LIMIT
  const resuming = new Set<string>()
  const telegram = options.telegram ?? createTelegramApi()
  const { secrets } = options
  const openFile = options.openFile ?? openInIde
  const uploadsRoot = options.uploadsRoot ?? join(homeDirectory(), 'uploads')
  const uploadLimit = options.uploadLimit ?? UPLOAD_LIMIT
  const notifier = new Notifier({ store, api: telegram, secrets })
  const clients = new Set<WebSocket>()
  const macAlerts = new MacAlerts(store)
  const clientInfo = new Map<WebSocket, ClientInfo>()
  const waiters = new Map<string, Set<Waiter>>()
  let rateLimits: RateLimit[] = JSON.parse(store.meta('rateLimits') ?? '[]') as RateLimit[]
  let unbridged: RegistryEntry[] = []
  const pinHandled = new Map<string, number>()
  let broadcastTimer: NodeJS.Timeout | null = null
  let ticks = 0

  for (const ask of store.pendingAsks().filter(pending => pending.kind === 'permission')) {
    store.closeAsk(ask.id, 'expired', null, now())
  }

  const sessionView = (session: SessionState, asks: readonly Ask[], at: number) => {
    const status = computeStatus(session, asks, at, settings)

    return { ...session, status, stage: computeStage(session, status) }
  }

  const viewing = (): Viewing => {
    const visible = [...clientInfo.values()].filter(info => info.isVisible)

    return {
      sessionIds: new Set(visible.flatMap(info => (info.sessionId === null ? [] : [info.sessionId]))),
      isAnyPanelVisible: visible.length > 0,
    }
  }

  const macAlertsView = () => ({
    ...macAlerts.settings(),
    isAppRunning: [...clientInfo.values()].some(info => info.isApp),
  })

  const dispatcherSettings = (): DispatcherSettings => ({
    ...EMPTY_SETTINGS,
    ...(JSON.parse(store.meta('dispatcher') ?? '{}') as Partial<DispatcherSettings>),
  })

  const addedProjects = () => dispatcherSettings().added.filter(path => resolveProject(path) !== null)

  const taskGroups = () => JSON.parse(store.meta('taskGroups') ?? '[]') as TaskGroup[]

  const catalog = (extra: string | null = null): CatalogProject[] => {
    const stored = dispatcherSettings()
    const roots = [...store.sessions.values()].map(session => session.repoRoot || session.cwd)
    const paths = [...new Set([...listProjects(roots), ...addedProjects()])]
    const isMissing = extra !== null && !paths.includes(extra) && roots.includes(extra) && existsSync(extra)

    return [...paths, ...(isMissing ? [extra] : [])].map(path => describeProject(readProject(path), stored))
  }

  const rememberTask = (taskId: string, started: readonly TaskGroup['sessions'][number][]) => {
    const recent = taskGroups().filter(group => group.at > now() - RETENTION_MS)
    const known = recent.find(group => group.id === taskId)
    const group = { id: taskId, at: now(), sessions: [...(known?.sessions ?? []), ...started] }

    store.setMeta('taskGroups', JSON.stringify([...recent.filter(other => other.id !== taskId), group]))
    scheduleBroadcast()
  }

  const handleDispatch = async (request: IncomingMessage, response: ServerResponse) => {
    const body = (await readJson(request, PANEL_BODY_LIMIT)) as {
      text?: unknown
      project?: unknown
      attachments?: unknown
      answers?: unknown
    }
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const project = typeof body.project === 'string' ? body.project : null
    const projects = catalog(project)
    const offered = projects.filter(item => (project === null ? !item.isHidden : item.path === project))

    if (text === '' || text.length > TASK_LIMIT || offered.length === 0) {
      return json(response, 422, { error: offered.length === 0 ? 'no_projects' : 'invalid_task' })
    }

    const answers = (Array.isArray(body.answers) ? body.answers : []).slice(-ANSWER_LIMIT).map(item => ({
      question: String(item?.question ?? ''),
      answer: String(item?.answer ?? ''),
    }))
    const attachments = Number(body.attachments) || 0

    const plan = await dispatch({ text, project, attachments, answers }, offered, dispatcherSettings(), askDispatcher, readTicket)

    return json(response, 200, plan)
  }

  const handleTasks = async (request: IncomingMessage, response: ServerResponse) => {
    const body = (await readJson(request, PANEL_BODY_LIMIT)) as {
      taskId?: unknown
      sessions?: unknown
      siblings?: unknown
      attachments?: unknown
    }
    const sessions = parsePlanned(body.sessions)
    const siblings = parsePlanned(body.siblings ?? [])
    const attachments = Array.isArray(body.attachments) ? body.attachments.map(String) : []
    const roots = [...store.sessions.values()].flatMap(session => [session.repoRoot, session.cwd])
    const allowed = new Set([...roots, ...listProjects(roots), ...addedProjects()])
    const isValid =
      typeof body.taskId === 'string' &&
      /^[0-9a-f-]{36}$/.test(body.taskId) &&
      sessions !== null &&
      siblings !== null &&
      sessions.length > 0 &&
      sessions.every(session => session.project !== '' && allowed.has(session.project)) &&
      attachments.every(path => uploadPath(uploadsRoot, basename(dirname(path)), basename(path)) === path)

    if (!isValid) {
      return json(response, 422, { error: 'invalid_session_request' })
    }

    const all = [...sessions, ...siblings].map(session => ({
      name: session.name || basename(session.project),
      projectName: basename(session.project),
      task: session.task,
    }))
    const results = await Promise.all(
      sessions.map(async (session, index) => {
        const prompt = firstPrompt(session, all.filter((_, other) => other !== index), attachments)
        const started = await startBackground(session.project, prompt, settings.modDir, session.name)

        if (started.id !== null) {
          pin(started.id, true)
        }

        return {
          id: started.id,
          error: started.id === null ? started.error ?? (started.output || 'Claude Code не повернув номер сесії') : null,
        }
      }),
    )
    const started = results.flatMap((result, index) =>
      result.id === null ? [] : [{ id: result.id, name: all[index]?.name ?? '' }],
    )

    if (started.length > 0) {
      rememberTask(body.taskId as string, started)
    }

    return json(response, 200, { results })
  }

  const snapshot = () => {
    const at = now()
    const asks = store.pendingAsks()

    return {
      now: at,
      sessions: [...store.sessions.values()].map(session => sessionView(session, asks, at)),
      asks,
      rateLimits,
      unbridged,
      testRuns: store.testRuns(20),
      telegram: notifier.view(),
      checks: store.latestChecks().map(run => checkView(run, settings)),
      buttons: JSON.parse(store.meta('buttons') ?? '[]') as QuickButton[],
      alerts: macAlerts.unread().map(alertView),
      macAlerts: macAlertsView(),
      taskGroups: taskGroups(),
    }
  }

  const send = (message: unknown) => {
    const text = JSON.stringify(message)

    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) {
        continue
      }

      if (client.bufferedAmount > clientBacklogLimit) {
        client.terminate()
      } else {
        client.send(text)
      }
    }
  }

  const scheduleBroadcast = () => {
    broadcastTimer ??= setTimeout(() => {
      broadcastTimer = null
      send({ type: 'state', state: snapshot() })
    }, 100)
  }

  const publishRows = (rows: readonly Row[]) => {
    if (rows.length > 0) {
      send({ type: 'rows', rows })
    }
  }

  const publishOutbox = (item: OutboxItem | null) => {
    if (item !== null) {
      send({ type: 'outbox', item })
    }
  }

  const settleWaiters = (ask: Ask) => {
    for (const wake of waiters.get(ask.id) ?? []) {
      wake(ask)
    }

    waiters.delete(ask.id)
  }

  const continueClearedSession = (session: SessionState) => {
    const at = now()
    const cleared = [...store.sessions.values()].find(
      other =>
        other.id !== session.id &&
        other.pid === session.pid &&
        other.endReason === 'clear' &&
        other.endedAt !== null &&
        at - other.endedAt < CLEAR_FOLLOW_MS,
    )

    if (cleared === undefined || session.continuedFrom !== null) {
      return
    }

    session.continuedFrom = cleared.id

    if (cleared.nameSource === 'panel' && session.nameSource !== 'registry') {
      session.name = cleared.name
      session.nameSource = 'panel'
    }

    scheduleBroadcast()
  }

  const closeAsk = (id: string, status: 'terminal' | 'expired') => {
    const closed = store.closeAsk(id, status, null, now())

    if (closed !== null) {
      settleWaiters(closed)
      scheduleBroadcast()
    }
  }

  const pendingExit = (sessionId: string) => store.pendingMessages(EXIT_COMMAND).find(item => item.sessionId === sessionId)

  // A dialog the person opened in the terminal is their own business until it holds back what the panel sent.
  const heldByDialog = (session: SessionState): string | null => {
    if (session.turnId !== null || session.runningTool !== null) {
      return null
    }

    if (pendingExit(session.id)?.status === 'claimed') {
      return EXIT_DIALOG
    }

    const latest = store.outboxFor(session.id, 1)[0]

    return latest?.status === 'queued' || latest?.status === 'claimed' ? OPEN_DIALOG : null
  }

  const syncWaiting = (session: SessionState, entry: RegistryEntry) => {
    const reported = entry.isAlive && entry.status === 'waiting' ? (entry.waitingFor ?? null) : null
    const what = reported === OPEN_DIALOG ? heldByDialog(session) : reported
    const isWaiting = what !== null && TERMINAL_WAITS.has(what)

    if (isWaiting && session.waitingFor?.what !== what) {
      session.waitingFor = { what, since: now() }
      scheduleBroadcast()
    } else if (!isWaiting && session.waitingFor !== null) {
      session.waitingFor = null
      scheduleBroadcast()
    }
  }

  const closeAnsweredPermissions = (asks: readonly Ask[], entries: readonly RegistryEntry[]) => {
    for (const ask of asks) {
      const entry = entries.find(candidate => candidate.sessionId === ask.sessionId && candidate.isAlive)
      const isSettledInTerminal = entry !== undefined && entry.status !== null && entry.status !== 'waiting'

      if (ask.kind === 'permission' && isSettledInTerminal && now() - ask.createdAt > PERMISSION_GRACE_MS) {
        closeAsk(ask.id, 'terminal')
      }
    }
  }

  // Claude Code stops an unpinned background session after an hour idle, whoever started it.
  // Once per process: a pin the person removes in Claude Code stays removed.
  const pinBackground = (entries: readonly RegistryEntry[]) => {
    const running = entries.filter(entry => entry.isAlive && entry.kind === 'bg')
    const runningIds = new Set(running.map(entry => entry.sessionId))

    for (const id of pinHandled.keys()) {
      if (!runningIds.has(id)) {
        pinHandled.delete(id)
      }
    }

    for (const entry of running) {
      if (pinHandled.get(entry.sessionId) !== entry.pid && pin(entry.sessionId, true)) {
        pinHandled.set(entry.sessionId, entry.pid)
      }
    }
  }

  const syncRegistry = () => {
    const entries = registry()

    pinBackground(entries)

    const known = new Set<string>()

    for (const entry of entries) {
      const session = store.sessions.get(entry.sessionId)

      if (session === undefined) {
        continue
      }

      known.add(entry.sessionId)
      syncWaiting(session, entry)

      if (session.pid !== entry.pid || session.isBackground !== (entry.kind === 'bg')) {
        session.pid = entry.pid
        session.isBackground = entry.kind === 'bg'
        continueClearedSession(session)
        store.touch(session)
      }

      if (entry.isAlive && entry.name !== null && entry.name !== session.registryName) {
        const isChosenName = entry.nameSource !== 'derived'

        session.registryName = entry.name

        if (isChosenName || session.nameSource === 'fallback') {
          session.name = entry.name
          session.nameSource = isChosenName ? 'registry' : 'fallback'
        }

        store.touch(session)
      }
    }

    closeAnsweredPermissions(store.pendingAsks(), entries)
    unbridged = entries.filter(entry => entry.isAlive && !known.has(entry.sessionId))

    const alivePids = new Set(entries.filter(entry => entry.isAlive).map(entry => entry.pid))
    const at = now()

    for (const session of store.sessions.values()) {
      if (session.endedAt === null && session.pid !== null && !alivePids.has(session.pid)) {
        session.endedAt = at
        session.endReason = 'process_gone'
        session.turnId = null
        session.runningTool = null
        session.waitingFor = null
        store.touch(session)
        scheduleBroadcast()
      }
    }

    for (const item of store.pendingMessages(EXIT_COMMAND)) {
      // Left in the queue, it would close the session again right after it is resumed.
      if ((store.sessions.get(item.sessionId)?.endedAt ?? null) !== null) {
        publishOutbox(store.settleOutbox(item.id, 'delivered', null, at))
      }
    }
  }

  const outputOf = (session: SessionState, run: TestRun): string | null => {
    const patterns = commandPatterns(run.kind ?? 'tests', settings)
    const path = outputTarget(run.command, session.cwd, patterns) ?? findOutputFile(session.id, run.startedAt)

    return path === null ? null : readOutput(path)
  }

  const isAbandoned = (session: SessionState, run: TestRun, at: number) =>
    run.isBackground === true && (session.endedAt !== null || at - run.startedAt > BACKGROUND_LIMIT_MS)

  const lastLines = (output: string) =>
    output.replace(/\r/g, '\n').split('\n').filter(line => line.trim() !== '').slice(-TAIL_LINES).join('\n')

  const watchTests = (at: number): boolean => {
    let hasChanged = false

    for (const session of store.sessions.values()) {
      const run = session.tests

      if (run === null || run.endedAt !== null) {
        continue
      }

      if (isAbandoned(session, run, at)) {
        finishRun(store, session, 'tests', { failed: null }, at)
        hasChanged = true

        continue
      }

      const output = outputOf(session, run)
      const parsed = output === null ? null : parseTestOutput(output)

      if (parsed !== null && run.isBackground === true && parsed.isFinal) {
        const { isFinal: _isFinal, ...counters } = parsed

        finishRun(store, session, 'tests', { failed: parsed.failed > 0, progress: { ...counters, updatedAt: at }, tail: lastLines(output as string) }, at)
        hasChanged = true
      } else if (parsed !== null) {
        applyTestProgress(store, session, parsed, at)
        hasChanged = true
      }
    }

    for (const session of store.sessions.values()) {
      const run = session.check

      if (run === null || run.endedAt !== null) {
        continue
      }

      if (isAbandoned(session, run, at)) {
        finishRun(store, session, 'check', { failed: null }, at)
        hasChanged = true

        continue
      }

      const output = outputOf(session, run)
      const verdict = output === null || run.isBackground !== true ? null : checkVerdict(run.tool ?? '', output)
      const progress = output === null ? null : parseCheckProgress(run.tool ?? '', output)

      if (verdict !== null) {
        finishRun(store, session, 'check', { ...verdict, tail: lastLines(output as string) }, at)
        hasChanged = true
      } else if (progress !== null) {
        applyCheckProgress(store, session, progress, at)
        hasChanged = true
      }
    }

    return hasChanged
  }

  const resumePinned = async (session: SessionState): Promise<BackgroundResult> => {
    const result = await resume(session.cwd, session.id)

    if (result.error === null) {
      pin(result.id ?? session.id, true)
    }

    return result
  }

  const wakeStopped = (session: SessionState) => {
    const isRunning = registry().some(entry => entry.sessionId === session.id && entry.isAlive)

    if (!session.isBackground || session.endedAt === null || session.cwd === '' || isRunning || resuming.has(session.id)) {
      return
    }

    resuming.add(session.id)
    void resumePinned(session).finally(() => resuming.delete(session.id))
  }

  const terminateIfFree = (sessionId: string): boolean => {
    const session = store.sessions.get(sessionId)
    const entry = registry().find(candidate => candidate.sessionId === sessionId && candidate.isAlive)
    const isFree = session?.turnId === null && session.runningTool === null && entry?.status === 'idle'

    if (!isFree || entry === undefined) {
      return false
    }

    process.kill(entry.pid, 'SIGTERM')

    return true
  }

  const terminateAtExitDialog = (session: SessionState): boolean => {
    const entry = registry().find(candidate => candidate.sessionId === session.id && candidate.isAlive)
    const isHeld = entry?.status === 'waiting' && entry.waitingFor === OPEN_DIALOG && heldByDialog(session) === EXIT_DIALOG

    if (!isHeld) {
      return false
    }

    process.kill(entry.pid, 'SIGTERM')

    return true
  }

  const tick = () => {
    const at = now()
    let hasChanged = false

    ticks += 1
    hasChanged = watchTests(at)
    syncRegistry()

    const asks = store.pendingAsks()

    for (const session of store.sessions.values()) {
      if (store.logStatus(session.id, computeStatus(session, asks, at, settings), at)) {
        hasChanged = true
      }
    }

    for (const ask of asks) {
      const session = store.sessions.get(ask.sessionId)
      const isGone = session === undefined || computeStatus(session, [], at, settings) === 'offline'

      if (isGone) {
        const closed = store.closeAsk(ask.id, 'expired', null, at)

        if (closed !== null) {
          settleWaiters(closed)
          hasChanged = true
        }
      }
    }

    const views = [...store.sessions.values()].map(session => sessionView(session, asks, at))
    const alerted = macAlerts.tick(at, views, asks, rateLimits, viewing())

    notifier.tick(at, views, asks, rateLimits)

    for (const alert of alerted.created) {
      send({ type: 'alert', alert: alertView(alert) })
    }

    if (alerted.changed) {
      hasChanged = true
    }

    store.flush()

    if (hasChanged) {
      scheduleBroadcast()
    }

    if (ticks % 3600 === 0) {
      store.prune(at)
      pruneUploads(uploadsRoot, at - RETENTION_MS)
    }
  }

  const handleMod = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    if (!isKeyValid(request.headers['x-ccc-key'], settings.key)) {
      return json(response, 401, { error: 'unauthorized' })
    }

    const parts = url.pathname.split('/').filter(Boolean)

    if (url.pathname === '/api/mod/events' && request.method === 'POST') {
      const body = (await readJson(request, MOD_BODY_LIMIT)) as { sessionId: string; events: ModEvent[] }
      const change = applyEvents(store, settings, body.sessionId, body.events, now())

      if (change.rateLimits !== null) {
        rateLimits = change.rateLimits
        store.setMeta('rateLimits', JSON.stringify(rateLimits))
      }

      for (const ask of change.closedAsks) {
        settleWaiters(ask)
      }

      publishRows(change.rows)
      scheduleBroadcast()

      return json(response, 200, { ok: true })
    }

    if (url.pathname === '/api/mod/poll' && request.method === 'GET') {
      const sessionId = url.searchParams.get('session') ?? ''
      const session = store.sessions.get(sessionId)

      if (session !== undefined) {
        session.lastSeenAt = now()
        store.touch(session)
      }

      const idle = url.searchParams.get('idle')
      const isClaiming = url.searchParams.get('claim') !== '0'
      const command = isClaiming ? store.claimNext(sessionId, now(), idle === null ? null : idle === '1') : null

      publishOutbox(command)

      return json(response, 200, { commands: command === null ? [] : [command], override: session?.override ?? null })
    }

    if (parts[2] === 'commands' && parts[3] !== undefined && request.method === 'POST') {
      const body = (await readJson(request, PANEL_BODY_LIMIT)) as {
        status: 'delivered' | 'dropped' | 'queued'
        reason?: string
      }

      const item = store.settleOutbox(parts[3], body.status, body.reason ?? null, now())
      const isRefusedExit = item?.text === EXIT_COMMAND && body.status === 'dropped'

      publishOutbox(isRefusedExit && terminateIfFree(item.sessionId) ? store.settleOutbox(item.id, 'delivered', null, now()) : item)

      return json(response, 200, { ok: true })
    }

    if (url.pathname === '/api/mod/asks' && request.method === 'POST') {
      const body = (await readJson(request, MOD_BODY_LIMIT)) as Omit<
        Ask,
        'status' | 'answer' | 'createdAt' | 'updatedAt' | 'answerable'
      >
      const ask = store.createAsk({ ...body, answerable: body.blockedBy === null }, now())

      scheduleBroadcast()

      return json(response, 200, { ask })
    }

    if (url.pathname === '/api/mod/permission' && request.method === 'POST') {
      const ask = permissionAsk((await readJson(request, MOD_BODY_LIMIT)) as PermissionInput, randomUUID())

      if (ask === null || !store.sessions.has(ask.sessionId)) {
        return response.writeHead(204).end()
      }

      store.createAsk(ask, now())
      scheduleBroadcast()

      if (!ask.answerable) {
        return response.writeHead(204).end()
      }

      const answered = await waitForAsk(waiters, ask.id, null, response)
      const decision = permissionDecision(answered)

      if (answered === null) {
        closeAsk(ask.id, 'terminal')
      }

      return decision === null ? response.writeHead(204).end() : json(response, 200, decision)
    }

    if (parts[2] === 'asks' && parts[3] !== undefined && parts[4] === 'wait' && request.method === 'GET') {
      const id = parts[3]
      const ask = store.ask(id)

      if (ask === null) {
        return json(response, 404, { error: 'not_found' })
      }

      if (ask.status !== 'pending') {
        return json(response, 200, { ask })
      }

      const limit = Math.min(Number(url.searchParams.get('ms') ?? LONG_POLL_LIMIT_MS), LONG_POLL_LIMIT_MS)
      const answered = await waitForAsk(waiters, id, limit, response)

      return json(response, 200, { ask: answered ?? store.ask(id) })
    }

    if (parts[2] === 'asks' && parts[3] !== undefined && parts[4] === 'close' && request.method === 'POST') {
      const body = (await readJson(request, PANEL_BODY_LIMIT)) as { status: 'terminal' | 'expired' }
      const closed = store.closeAsk(parts[3], body.status, null, now())

      if (closed !== null) {
        settleWaiters(closed)
      }

      scheduleBroadcast()

      return json(response, 200, { ok: true })
    }

    return json(response, 404, { error: 'not_found' })
  }

  const handleTelegram = async (request: IncomingMessage, response: ServerResponse, action: string | undefined) => {
    const answer = (body: object = {}) => {
      scheduleBroadcast()

      return json(response, 200, { ...notifier.view(), ...body })
    }

    if (action === undefined && request.method === 'GET') {
      return answer()
    }

    if (request.method !== 'POST') {
      return json(response, 405, { error: 'method_not_allowed' })
    }

    const body = (await readJson(request, PANEL_BODY_LIMIT)) as Record<string, unknown>

    try {
      if (action === 'settings') {
        const events = notifier.settings().events

        for (const event of NOTIFY_EVENTS) {
          const value = (body.events as Partial<Record<NotifyEvent, unknown>> | undefined)?.[event]

          events[event] = typeof value === 'boolean' ? value : events[event]
        }

        const isOn = typeof body.enabled === 'boolean' ? body.enabled : notifier.settings().enabled

        const doneMinutes = minutesOf(body.doneMinutes) ?? notifier.settings().doneMinutes

        notifier.update({ events, doneMinutes, enabled: isOn && notifier.isReady() })

        return answer()
      }

      if (action === 'project') {
        notifier.setProject(String(body.repoKey ?? ''), body.enabled === true)

        return answer()
      }

      if (action === 'token') {
        const token = String(body.token ?? '').trim()

        if (!isTokenFormat(token)) {
          return json(response, 422, { error: 'Це не схоже на токен бота' })
        }

        const botName = await telegram.getBotName(token)

        await secrets.writeToken(token)
        notifier.update({ botName })

        return answer()
      }

      if (action === 'forget') {
        await secrets.deleteToken()
        notifier.update({ botName: null, chatId: null, chatTitle: null, enabled: false })

        return answer()
      }

      if (action === 'chats') {
        const token = await secrets.readToken()

        return token === null
          ? json(response, 422, { error: 'Спершу збережи токен бота' })
          : answer({ chats: await telegram.findChats(token) })
      }

      if (action === 'chat') {
        const chatId = String(body.chatId ?? '').trim()

        if (!/^-?\d+$/.test(chatId)) {
          return json(response, 422, { error: 'Id чату це число' })
        }

        notifier.update({ chatId, chatTitle: typeof body.chatTitle === 'string' ? body.chatTitle : null })

        return answer()
      }

      if (action === 'test') {
        await notifier.sendTest()

        return answer()
      }
    } catch (error) {
      if (error instanceof TelegramError) {
        return json(response, 502, { error: error.message })
      }

      throw error
    }

    return json(response, 404, { error: 'not_found' })
  }

  const handleMacAlerts = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.method === 'GET') {
      return json(response, 200, macAlertsView())
    }

    if (request.method !== 'POST') {
      return json(response, 405, { error: 'method_not_allowed' })
    }

    const body = (await readJson(request, PANEL_BODY_LIMIT)) as {
      enabled?: unknown
      events?: Record<string, unknown>
      doneMinutes?: unknown
    }
    const events: Partial<Record<MacEvent, boolean>> = {}

    for (const event of MAC_EVENTS) {
      const value = body.events?.[event]

      if (typeof value === 'boolean') {
        events[event] = value
      }
    }

    macAlerts.update({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      events,
      doneMinutes: minutesOf(body.doneMinutes),
    })
    scheduleBroadcast()

    return json(response, 200, macAlertsView())
  }

  const handleClientMessage = (ws: WebSocket, data: unknown) => {
    const info = clientInfo.get(ws)
    let message: { type?: unknown; client?: unknown; sessionId?: unknown; isVisible?: unknown }

    try {
      message = JSON.parse(String(data)) as typeof message
    } catch {
      return
    }

    if (info === undefined || typeof message !== 'object' || message === null) {
      return
    }

    if (message.type === 'hello' && message.client === 'mac-app') {
      info.isApp = true
      scheduleBroadcast()
    }

    if (message.type === 'viewing') {
      info.sessionId = typeof message.sessionId === 'string' ? message.sessionId : null
      info.isVisible = message.isVisible === true

      if (macAlerts.markViewed(viewing(), now())) {
        scheduleBroadcast()
      }
    }
  }

  const handleUpload = async (request: IncomingMessage, response: ServerResponse, folder: string) => {
    const bytes = await readBytes(request, uploadLimit)
    const name = safeDecode(String(request.headers['x-file-name'] ?? '')) || 'file'

    return json(response, 200, { upload: saveUpload(uploadsRoot, folder, name, bytes, now()) })
  }

  const handlePanelApi = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    if (!isPanelRequestAllowed(request, settings)) {
      return json(response, 401, { error: 'unauthorized' })
    }

    const parts = url.pathname.split('/').filter(Boolean)

    if (parts[2] === 'telegram') {
      return handleTelegram(request, response, parts[3])
    }

    if (url.pathname === '/api/panel/mac-alerts') {
      return handleMacAlerts(request, response)
    }

    if (url.pathname === '/api/panel/buttons' && request.method === 'POST') {
      const body = (await readJson(request, PANEL_BODY_LIMIT)) as { buttons?: unknown }
      const buttons = parseButtons(body.buttons)

      if (buttons === null) {
        return json(response, 422, { error: 'invalid_buttons' })
      }

      store.setMeta('buttons', JSON.stringify(buttons))
      scheduleBroadcast()

      return json(response, 200, { buttons })
    }

    if (parts[2] === 'uploads' && parts.length === 5 && request.method === 'GET') {
      const path = uploadPath(uploadsRoot, safeDecode(parts[3] ?? ''), safeDecode(parts[4] ?? ''))

      if (path === null) {
        return json(response, 404, { error: 'not_found' })
      }

      response.writeHead(200, {
        'Content-Type': mediaType(path),
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      })

      return createReadStream(path).pipe(response)
    }

    if (url.pathname === '/api/panel/state' && request.method === 'GET') {
      return json(response, 200, snapshot())
    }

    if (url.pathname === '/api/panel/timeline' && request.method === 'GET') {
      return json(response, 200, { entries: store.statusLog(now() - 60 * 60 * 1000 - 1) })
    }

    if (parts[2] === 'sessions' && parts[3] !== undefined) {
      const session = store.sessions.get(parts[3])

      if (session === undefined) {
        return json(response, 404, { error: 'not_found' })
      }

      if (parts[4] === 'uploads' && request.method === 'POST') {
        return handleUpload(request, response, session.id)
      }

      if (parts[4] === 'rows' && request.method === 'GET') {
        const before = url.searchParams.get('before')

        return json(response, 200, {
          rows: store.rows(session.id, 400, before === null ? undefined : Number(before)),
          outbox: store.outboxFor(session.id, 50),
        })
      }

      if (parts[4] === 'messages' && request.method === 'POST') {
        const { text } = (await readJson(request, PANEL_BODY_LIMIT)) as { text?: string }
        const trimmed = (text ?? '').trim()

        if (trimmed === '') {
          return json(response, 422, { error: 'empty_message' })
        }

        const isShell = trimmed.startsWith('!')
        const command = trimmed.slice(1).trim()

        if (isShell && command === '') {
          return json(response, 422, { error: 'empty_command' })
        }

        if (isShell && !supportsShell(session.modVersion)) {
          return json(response, 409, { error: 'mod_outdated' })
        }

        const item = isShell ? store.enqueue(session.id, 'bash', command, now()) : store.enqueue(session.id, 'message', trimmed, now())

        publishOutbox(item)
        wakeStopped(session)

        return json(response, 200, { item })
      }

      if (parts[4] === 'commands' && request.method === 'GET') {
        return json(response, 200, { commands: store.commands(session.id) })
      }

      if (parts[4] === 'diff' || parts[4] === 'open') {
        const isOpen = parts[4] === 'open' && request.method === 'POST'
        const body = (isOpen ? await readJson(request, PANEL_BODY_LIMIT) : {}) as { path?: string; line?: number | null }
        const path = isOpen ? (body.path ?? '') : (url.searchParams.get('path') ?? '')
        const file = session.files.find(candidate => candidate.path === path)

        if (file === undefined || !isSafePath(path)) {
          return json(response, 404, { error: 'not_a_changed_file' })
        }

        if (!isOpen) {
          const diff = await readDiff(session.cwd, file)

          return diff === null ? json(response, 502, { error: 'git_failed' }) : json(response, 200, diff)
        }

        const absolute = await absolutePath(session.cwd, file)
        const line = typeof body.line === 'number' ? body.line : null
        const isOpened = absolute !== null && (await openFile(session.terminal, absolute, line))

        return json(response, isOpened ? 200 : 502, { ok: isOpened })
      }

      if (parts[4] === 'model' && request.method === 'POST') {
        const { model = null, effort = null } = (await readJson(request, PANEL_BODY_LIMIT)) as {
          model?: string | null
          effort?: string | null
        }

        if (!MODEL_CHOICES.includes(model) || !EFFORT_CHOICES.includes(effort)) {
          return json(response, 422, { error: 'invalid_choice' })
        }

        session.override = { model, effort }
        store.touch(session)
        scheduleBroadcast()

        return json(response, 200, { ok: true })
      }

      if (parts[4] === 'rename' && request.method === 'POST') {
        const { name } = (await readJson(request, PANEL_BODY_LIMIT)) as { name?: string }
        const clean = (name ?? '').replace(/\s+/g, ' ').trim()

        if (clean === '' || clean.length > NAME_LIMIT) {
          return json(response, 422, { error: 'invalid_name' })
        }

        session.name = clean
        session.nameSource = 'panel'
        store.touch(session)
        publishOutbox(store.enqueue(session.id, 'message', `/rename ${clean}`, now()))
        scheduleBroadcast()

        return json(response, 200, { ok: true })
      }

      if (parts[4] === 'close' && request.method === 'POST') {
        const entry = registry().find(candidate => candidate.sessionId === session.id && candidate.isAlive)

        if (entry?.kind === 'bg') {
          pinHandled.set(session.id, entry.pid)
          pin(session.id, false)

          const stopped = await stopBackground(session.cwd, session.id)

          return json(response, stopped.error === null ? 200 : 502, { ok: stopped.error === null })
        }

        const item = pendingExit(session.id) ?? store.enqueue(session.id, 'message', EXIT_COMMAND, now())

        publishOutbox(item)

        return json(response, 200, { item })
      }

      if (parts[4] === 'terminate' && request.method === 'POST') {
        return terminateAtExitDialog(session)
          ? json(response, 200, { ok: true })
          : json(response, 409, { error: 'no_exit_dialog' })
      }

      if (parts[4] === 'resume' && request.method === 'POST') {
        const isRunningNow = registry().some(entry => entry.sessionId === session.id && entry.isAlive)

        if (session.cwd === '' || isRunningNow) {
          return json(response, 409, { error: 'session_is_open' })
        }

        return json(response, 200, await resumePinned(session))
      }

      if (parts[4] === 'abort' && request.method === 'POST') {
        const item = store.enqueue(session.id, 'abort', '', now())

        publishOutbox(item)

        return json(response, 200, { item })
      }
    }

    if (parts[2] === 'checks' && parts[3] !== undefined && parts[4] === 'dismiss' && request.method === 'POST') {
      const isDone = dismissRun(store, safeDecode(parts[3]))

      scheduleBroadcast()

      return json(response, isDone ? 200 : 409, { ok: isDone })
    }

    if (parts[2] === 'outbox' && parts[3] !== undefined && parts[4] === 'cancel' && request.method === 'POST') {
      const item = store.cancelQueued(parts[3], now())

      publishOutbox(item)

      return json(response, item === null ? 409 : 200, { ok: item !== null })
    }

    if (parts[2] === 'outbox' && parts[3] !== undefined && parts[4] === 'force' && request.method === 'POST') {
      const { mode } = (await readJson(request, PANEL_BODY_LIMIT)) as { mode?: string }

      if (mode !== 'inject' && mode !== 'interrupt') {
        return json(response, 422, { error: 'invalid_mode' })
      }

      const item = store.forceQueued(parts[3], mode, now())

      publishOutbox(item)

      return json(response, item === null ? 409 : 200, { ok: item !== null })
    }

    if (parts[2] === 'outbox' && parts[3] !== undefined && parts[4] === 'dismiss' && request.method === 'POST') {
      const item = store.outboxItem(parts[3])

      if (item === null || item.status !== 'dropped') {
        return json(response, 409, { error: 'not_dismissable' })
      }

      publishOutbox(store.settleOutbox(item.id, 'dismissed', item.reason, now()))

      return json(response, 200, { ok: true })
    }

    if (url.pathname === '/api/panel/projects' && request.method === 'GET') {
      return json(response, 200, { projects: catalog(url.searchParams.get('project')), prefixes: dispatcherSettings().prefixes })
    }

    if (url.pathname === '/api/panel/projects' && request.method === 'POST') {
      const { path } = (await readJson(request, PANEL_BODY_LIMIT)) as { path?: unknown }
      const found = typeof path === 'string' ? resolveProject(path) : null

      if (found === null) {
        return json(response, 422, { error: 'no_folder' })
      }

      const stored = dispatcherSettings()
      const project = describeProject(readProject(found), { ...stored, added: [...stored.added, found] })

      return json(response, 200, { project: { ...project, isHidden: false } })
    }

    if (url.pathname === '/api/panel/dispatcher' && request.method === 'POST') {
      const parsed = parseSettings(await readJson(request, PANEL_BODY_LIMIT), dispatcherSettings())

      if (parsed === null) {
        return json(response, 422, { error: 'invalid_dispatcher' })
      }

      store.setMeta('dispatcher', JSON.stringify(parsed))

      return json(response, 200, { projects: catalog(), prefixes: parsed.prefixes })
    }

    if (url.pathname === '/api/panel/dispatch' && request.method === 'POST') {
      return handleDispatch(request, response)
    }

    if (url.pathname === '/api/panel/tasks' && request.method === 'POST') {
      return handleTasks(request, response)
    }

    if (url.pathname === '/api/panel/task-uploads' && request.method === 'POST') {
      return handleUpload(request, response, NEW_TASK_FOLDER)
    }

    if (parts[2] === 'asks' && parts[3] !== undefined && parts[4] === 'answer' && request.method === 'POST') {
      const ask = store.ask(parts[3])

      if (ask === null || ask.status !== 'pending') {
        return json(response, 409, { error: 'already_closed' })
      }

      if (!ask.answerable) {
        return json(response, 403, { error: 'terminal_only' })
      }

      const answer = await readJson(request, PANEL_BODY_LIMIT)
      const closed = store.closeAsk(ask.id, 'answered', answer, now())

      if (closed !== null) {
        settleWaiters(closed)
      }

      scheduleBroadcast()

      return json(response, 200, { ok: true })
    }

    return json(response, 404, { error: 'not_found' })
  }

  const handleStatic = (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const key = url.searchParams.get('key')

    if (key !== null && isKeyValid(key, settings.key)) {
      response.writeHead(303, {
        Location: '/',
        'Set-Cookie': `${COOKIE}=${settings.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
      })

      return response.end()
    }

    if (!isKeyValid(cookieKey(request), settings.key)) {
      response.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP })

      return response.end(
        '<!doctype html><html lang="uk"><meta charset="utf-8"><title>Центр керування</title>' +
          '<body style="background:#0F1216;color:#E8EBEF;font:16px system-ui;padding:40px">' +
          '<h1 style="font-size:20px">Потрібен ключ доступу</h1>' +
          '<p>Відкрий панель командою <code>npm run ccc -- open</code>.</p></body></html>',
      )
    }

    const root = resolve(webRoot)
    const candidate = normalize(join(root, decodeURIComponent(url.pathname)))
    const isInside = candidate === root || candidate.startsWith(root + sep)
    const path = isInside && existsSync(candidate) && statSync(candidate).isFile() ? candidate : join(root, 'index.html')

    if (!existsSync(path)) {
      response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })

      return response.end('Інтерфейс не зібрано: виконай npm run build')
    }

    response.writeHead(200, {
      'Content-Type': MIME[extname(path)] ?? 'application/octet-stream',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': path.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000, immutable',
    })
    createReadStream(path).pipe(response)
  }

  const routeFor = (path: string) => {
    if (path.startsWith('/api/mod/')) {
      return handleMod
    }

    if (path.startsWith('/api/panel/')) {
      return handlePanelApi
    }

    return async (request: IncomingMessage, response: ServerResponse, url: URL) =>
      handleStatic(request, response, url)
  }

  const server = createServer((request, response) => {
    if (!isHostAllowed(request, settings)) {
      return json(response, 403, { error: 'host_not_allowed' })
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const route = routeFor(url.pathname)(request, response, url)

    route.catch(error => {
      if (!response.headersSent) {
        json(response, error instanceof HttpError ? error.status : 500, {
          error: error instanceof HttpError ? error.message : 'internal',
        })
      }
    })
  })

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 })

  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws' || !isHostAllowed(request, settings) || !isPanelRequestAllowed(request, settings)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')

      return socket.destroy()
    }

    sockets.handleUpgrade(request, socket, head, ws => {
      clients.add(ws)
      clientInfo.set(ws, { isApp: false, sessionId: null, isVisible: false })
      ws.send(JSON.stringify({ type: 'state', state: snapshot() }))
      ws.on('message', data => handleClientMessage(ws, data))
      ws.on('close', () => {
        const wasApp = clientInfo.get(ws)?.isApp === true

        clients.delete(ws)
        clientInfo.delete(ws)

        if (wasApp) {
          scheduleBroadcast()
        }
      })
    })
  })

  let ticker: NodeJS.Timeout | null = null

  return {
    server,
    listen: () =>
      new Promise((done, fail) => {
        server.once('error', fail)
        server.listen(settings.port, '127.0.0.1', () => {
          const address = server.address()

          ticker = setInterval(tick, TICK_MS)
          done(typeof address === 'object' && address !== null ? address.port : settings.port)
        })
      }),
    close: () =>
      new Promise(done => {
        if (ticker !== null) {
          clearInterval(ticker)
        }

        if (broadcastTimer !== null) {
          clearTimeout(broadcastTimer)
        }

        for (const client of clients) {
          client.terminate()
        }

        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}

type ClientInfo = {
  isApp: boolean
  sessionId: string | null
  isVisible: boolean
}

function checkView(run: TestRun, settings: Settings) {
  return {
    ...run,
    kind: run.kind ?? 'tests',
    tool: run.tool ?? describeCheck(run.command, settings)?.tool ?? toolName(run.command),
    summary: run.summary ?? null,
    tail: run.tail ?? null,
  }
}

function alertView(alert: Alert) {
  return {
    id: alert.id,
    sessionId: alert.sessionId,
    event: alert.event,
    title: alert.title,
    body: alert.body,
    createdAt: alert.createdAt,
  }
}

class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function waitForAsk(
  waiters: Map<string, Set<Waiter>>,
  id: string,
  limit: number | null,
  response: ServerResponse,
): Promise<Ask | null> {
  return new Promise(done => {
    const set = waiters.get(id) ?? new Set<Waiter>()
    let timer: NodeJS.Timeout | null = null

    const finish = (ask: Ask | null) => {
      if (timer !== null) {
        clearTimeout(timer)
      }

      set.delete(wake)
      done(ask)
    }

    const wake: Waiter = ask => finish(ask)

    set.add(wake)
    waiters.set(id, set)
    timer = limit === null ? null : setTimeout(() => finish(null), limit)
    response.once('close', () => finish(null))
  })
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

function minutesOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= DONE_MINUTES_LIMIT ? value : undefined
}

function supportsShell(modVersion: string | null): boolean {
  const [major = 0, minor = 0] = (modVersion ?? '').split('.').map(Number)

  return major > 0 || minor >= 8
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

async function readBytes(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of request) {
    const piece = chunk as Buffer

    size += piece.length

    if (size > limit) {
      throw new HttpError(413, 'too_large')
    }

    chunks.push(piece)
  }

  return Buffer.concat(chunks)
}

async function readJson(request: IncomingMessage, limit: number): Promise<unknown> {
  const bytes = await readBytes(request, limit)

  try {
    return JSON.parse(bytes.toString('utf8') || '{}')
  } catch {
    throw new HttpError(400, 'invalid_json')
  }
}

function isKeyValid(given: string | string[] | undefined | null, expected: string): boolean {
  if (typeof given !== 'string') {
    return false
  }

  const left = Buffer.from(given)
  const right = Buffer.from(expected)

  return left.length === right.length && timingSafeEqual(left, right)
}

function cookieKey(request: IncomingMessage): string | undefined {
  return (request.headers.cookie ?? '')
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
}

function allowedHosts(settings: Settings, port: string): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`]
}

function isHostAllowed(request: IncomingMessage, settings: Settings): boolean {
  const port = String(request.socket.localPort ?? settings.port)

  return allowedHosts(settings, port).includes(request.headers.host ?? '')
}

function isPanelRequestAllowed(request: IncomingMessage, settings: Settings): boolean {
  if (!isKeyValid(cookieKey(request), settings.key)) {
    return false
  }

  const origin = request.headers.origin

  if (origin === undefined) {
    return request.method === 'GET'
  }

  const port = String(request.socket.localPort ?? settings.port)

  return allowedHosts(settings, port).some(host => origin === `http://${host}`)
}
