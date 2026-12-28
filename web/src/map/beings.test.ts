import assert from 'node:assert/strict'
import test from 'node:test'
import type { Ask, SessionView, Snapshot, Status } from '../model.ts'
import { assignSlots, beingsOf, byUrgency, describe, placeOf, settle, toolPose } from './beings.ts'
import type { Pose } from './beings.ts'

const NOW = 10_000_000
const RUN = { id: 'r', sessionId: 's', repoRoot: '/w/api', command: 'phpunit', expectedMs: null, startedAt: NOW - 1000, endedAt: null, failed: null, progress: null }

function session(status: Status, fields: Partial<SessionView> = {}): SessionView {
  return {
    id: 's', cwd: '/w/api', repoRoot: '/w/api', repoName: 'api', name: 'Логін', status, startedAt: NOW - 120_000, lastUserAt: null, lastTurnEndAt: null,
    runningTool: null, waitingFor: null, turnError: false, turnEndReason: null, tests: null, check: null, agents: [], endReason: null, continuedFrom: null,
    contextPercent: null, work: { commits: 0, pullRequests: [] }, ...fields,
  } as unknown as SessionView
}

function ask(fields: Partial<Ask>): Ask {
  return { id: 'a', sessionId: 's', kind: 'permission', tool: 'Bash', summary: 'git push', agentId: null, ...fields } as Ask
}

function snapshot(sessions: SessionView[], fields: Partial<Snapshot> = {}): Snapshot {
  return { now: NOW, sessions, asks: [], unbridged: [], ...fields } as unknown as Snapshot
}

const tool = (name: string, summary = '') => ({ runningTool: { id: 't', tool: name, summary, startedAt: NOW } })

const CASES: { title: string; session: SessionView; asks?: Ask[]; pose: Pose; text: string }[] = [
  { title: 'reading', session: session('work', tool('Read', 'a.ts')), pose: 'read', text: 'читає a.ts' },
  { title: 'editing', session: session('work', tool('Edit', 'a.ts')), pose: 'edit', text: 'править a.ts' },
  { title: 'a command without its cd', session: session('work', tool('Bash', 'cd /w/api && git status')), pose: 'command', text: '$ git status' },
  { title: 'a command after cd and a semicolon', session: session('work', tool('Bash', 'cd ~/api; git status')), pose: 'command', text: '$ git status' },
  { title: 'an mcp tool', session: session('work', tool('mcp__jira__getIssue', 'ABC-1')), pose: 'read', text: 'jira › getIssue ABC-1' },
  { title: 'an unknown tool', session: session('work', tool('SomethingNew')), pose: 'think', text: 'SomethingNew' },
  { title: 'thinking', session: session('work'), pose: 'think', text: 'думає' },
  { title: 'planning', session: session('work', { permissionMode: 'plan' }), pose: 'think', text: 'складає план' },
  { title: 'leading subagents', session: session('work', { agents: [{ id: '1', type: 'x', description: '', status: 'running' }, { id: '2', type: 'x', description: '', status: 'completed' }] }), pose: 'think', text: 'керує субагентами: 1' },
  { title: 'a static check', session: session('work', { ...tool('Bash', 'phpstan'), check: { ...RUN, kind: 'analysis', tool: 'PHPStan' } }), pose: 'check', text: 'перевіряє: PHPStan' },
  { title: 'tests', session: session('tests', { tests: { ...RUN, progress: { runner: 'phpunit', unit: 'tests', total: 40, done: 10, failed: 2, suites: [], updatedAt: NOW } } }), pose: 'tests', text: 'тести 10/40, упало 2' },
  { title: 'tests without counters', session: session('tests', { tests: RUN }), pose: 'tests', text: 'тести йдуть' },
  { title: 'a question', session: session('ask'), asks: [ask({ kind: 'question', summary: 'A чи B?' })], pose: 'question', text: 'A чи B?' },
  { title: 'a permission', session: session('ask'), asks: [ask({})], pose: 'permission', text: 'дозвіл на Bash: git push' },
  { title: 'a permission for a subagent', session: session('ask'), asks: [ask({ agentId: 'x' })], pose: 'permission', text: 'субагент: дозвіл на Bash: git push' },
  { title: 'a plan', session: session('ask'), asks: [ask({ tool: 'ExitPlanMode' })], pose: 'plan', text: 'затвердь план' },
  { title: 'a terminal permission', session: session('ask', { waitingFor: { what: 'permission prompt', since: NOW } }), pose: 'permission', text: 'дозвіл у терміналі' },
  { title: 'a terminal question', session: session('ask', { waitingFor: { what: 'input needed', since: NOW } }), pose: 'question', text: 'питання в терміналі' },
  { title: 'an exit to confirm', session: session('ask', { waitingFor: { what: 'exit dialog', since: NOW } }), pose: 'question', text: 'підтвердження виходу' },
  { title: 'an unknown terminal wait', session: session('ask', { waitingFor: { what: 'something', since: NOW } }), pose: 'question', text: 'чекає на тебе в терміналі' },
  { title: 'failed tests', session: session('fail'), pose: 'failed', text: 'тести впали · 2 хв' },
  { title: 'a failed turn', session: session('fail', { turnError: true }), pose: 'broken', text: 'хід завершився помилкою · 2 хв' },
  { title: 'finished work', session: session('waiting'), pose: 'done', text: 'закінчив, чекає на тебе · 2 хв' },
  { title: 'an interrupted turn', session: session('waiting', { turnEndReason: 'aborted' }), pose: 'done', text: 'перервано, чекає на тебе · 2 хв' },
  { title: 'finished with subagents still busy', session: session('waiting', { agents: [{ id: '1', type: 'x', description: '', status: 'running' }] }), pose: 'done', text: 'закінчив, чекає на тебе · 2 хв · субагентів: 1' },
  { title: 'a conversation', session: session('chat'), pose: 'chat', text: 'розмова з тобою · 2 хв' },
  { title: 'an idle session', session: session('idle'), pose: 'sleep', text: 'спить · 2 хв' },
]

for (const item of CASES) {
  test(`the map shows ${item.title}`, () => {
    const { pose, text } = describe(item.session, item.asks ?? [], NOW)

    assert.deepEqual({ pose, text }, { pose: item.pose, text: item.text })
  })
}

test('everyone who asks goes to the plaza', () => {
  assert.deepEqual((['question', 'permission', 'plan'] as const).map(placeOf), ['plaza', 'plaza', 'plaza'])
})

test('a turn error does not stand at the tests', () => {
  assert.equal(placeOf('broken'), 'hub')
  assert.equal(placeOf('failed'), 'tests')
})

test('progress comes from counters, then from the expected time', () => {
  const timed = session('tests', { tests: { ...RUN, expectedMs: 4000 } })

  assert.equal(describe(timed, [], NOW).progress, 0.25)
  assert.equal(describe(session('tests', { tests: RUN }), [], NOW).progress, null)
})

test('closed and continued sessions are not on the map', () => {
  const cleared = session('waiting', { id: 'old' })
  const next = session('work', { id: 'new', continuedFrom: 'old' })
  const { beings } = beingsOf(snapshot([session('offline', { id: 'gone' }), cleared, next]), NOW)

  assert.deepEqual(beings.map(being => being.id), ['new'])
})

test('a session without the bridge joins the project it runs in', () => {
  const entry = { pid: 1, sessionId: 'abcdefghij', cwd: '/w/api/web', name: null, entrypoint: null, kind: null, status: 'busy' }
  const { beings, projects } = beingsOf(snapshot([session('idle')], { unbridged: [entry, { ...entry, sessionId: 'z', cwd: '/w/other' }] }), NOW)

  assert.deepEqual(beings.slice(1).map(being => [being.pose, being.project, being.sessionId]), [['unbridged', '/w/api', null], ['unbridged', '/w/other', null]])
  assert.deepEqual(projects.map(project => project.name), ['api', 'other'])
})

test('short steps do not make a session run back and forth', () => {
  const start = settle(undefined, { pose: 'edit', hasTool: true }, 0)

  assert.equal(settle(start, { pose: 'command', hasTool: true }, 1000).pose, 'edit')
  assert.equal(settle(start, { pose: 'command', hasTool: true }, 6000).pose, 'command')
  assert.equal(settle(start, { pose: 'think', hasTool: false }, 6000).pose, 'edit')
  assert.equal(settle(start, { pose: 'think', hasTool: false }, 9000).pose, 'think')
  assert.equal(settle(start, { pose: 'permission', hasTool: true }, 100).pose, 'permission')
})

test('a project keeps its island when others come and go', () => {
  const first = assignSlots({}, ['a', 'b', 'c'], 8, 14)

  assert.deepEqual(first, { a: 0, b: 1, c: 2 })
  assert.deepEqual(assignSlots(first, ['c', 'a'], 8, 14), { c: 2, a: 0 })
  assert.deepEqual(assignSlots(first, ['a', 'c', 'new'], 8, 14), { a: 0, c: 2, new: 3 })
})

test('islands return from the outer sea when there is room again', () => {
  assert.deepEqual(assignSlots({ far: 11 }, ['far'], 8, 14), { far: 0 })
})

test('a full map takes the place of a project that is not here', () => {
  assert.deepEqual(assignSlots({ old: 0, a: 1 }, ['a', 'b'], 2, 2), { a: 1, b: 0 })
})

test('when there is no room, the quiet projects stay off the map', () => {
  const projects = ['a', 'b', 'c'].map(key => ({ key, name: key }))
  const { beings } = beingsOf(snapshot([session('work', { repoRoot: 'c' }), session('idle', { id: '2', repoRoot: 'a' }), session('ask', { id: '3', repoRoot: 'b' })]), NOW)

  assert.deepEqual(Object.keys(assignSlots({}, byUrgency(projects, beings), 2, 2)), ['b', 'c'])
})

test('every known tool has a place', () => {
  assert.deepEqual(['Read', 'Write', 'Bash', 'Agent'].map(toolPose), ['read', 'edit', 'command', 'think'])
})
