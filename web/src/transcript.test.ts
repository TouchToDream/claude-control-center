import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Row } from './model.ts'
import { buildTranscript, cleanOutput, diffLines, durationLabel, errorLine, firstLine, groupLabel, preview, shortPath, withoutCd } from './transcript.ts'
import type { GroupItem } from './transcript.ts'

let seq = 0

function row(kind: Row['kind'], changes: Partial<Row> = {}): Row {
  seq += 1

  return { seq, sessionId: 's', uuid: String(seq), ts: seq, agentId: null, kind, text: '', tool: null, toolUseId: null, detail: null, isError: false, viaPanel: false, ...changes }
}

const call = (id: string, tool = 'Bash') => row('tool', { tool, toolUseId: id })
const answer = (id: string, isError = false) => row('result', { toolUseId: id, isError })

test('a call and its result become one item, a lone result stays visible', () => {
  const items = buildTranscript([call('a'), answer('a'), answer('older')], false)

  assert.deepEqual(items.map(item => item.kind), ['tool', 'row'])
  assert.equal(items[0]?.kind === 'tool' && items[0].result?.toolUseId, 'a')
})

const kinds = (rows: Row[], isBusy: boolean) => buildTranscript(rows, isBusy).map(item => item.kind)

test('finished calls fold while Claude works, only the running one stays open', () => {
  const items = buildTranscript([call('a'), answer('a'), call('b', 'Read'), answer('b'), call('c')], true)

  assert.deepEqual(items.map(item => item.kind), ['group', 'tool'])
  assert.equal(groupLabel((items[0] as GroupItem).tools), '1 команда · читання: 1')
  assert.equal(items[1]?.kind === 'tool' && items[1].isRunning, true)
})

test('errors and edits stay outside the counter', () => {
  const rows = [call('a'), answer('a'), call('b'), answer('b'), call('c'), answer('c', true), call('d', 'Edit'), answer('d'), call('e'), answer('e')]

  assert.deepEqual(kinds(rows, true), ['group', 'tool', 'tool', 'tool'])
})

test('a call without a result is not running once the turn ended or Claude wrote on', () => {
  const isRunning = (rows: Row[], isBusy: boolean) => buildTranscript(rows, isBusy).some(item => item.kind === 'tool' && item.isRunning)

  assert.equal(isRunning([call('a')], true), true)
  assert.equal(isRunning([call('a')], false), false)
  assert.equal(isRunning([call('a'), row('assistant')], true), false)
})

test('a command without a description starts after its cd', () => {
  assert.equal(firstLine(withoutCd('cd /a/b && git status')), 'git status')
  assert.equal(firstLine(withoutCd('cd "/a b/c"\nls -la\npwd')), 'ls -la')
  assert.equal(withoutCd('cd /a/b'), 'cd /a/b')
  assert.equal(withoutCd('cdk deploy; ls'), 'cdk deploy; ls')
})

test('an error line skips the exit code and durations read as time', () => {
  assert.equal(errorLine('Exit code 1\nls: no such file'), 'ls: no such file')
  assert.equal(errorLine('Exit code 1'), 'Exit code 1')
  assert.deepEqual([400, 48_000, 321_000].map(durationLabel), ['', '48 с', '5 хв 21 с'])
})

test('output loses colours and the cwd note', () => {
  assert.equal(cleanOutput('\u001b[32mok\u001b[0m\nShell cwd was reset to /a/b\n'), 'ok')
})

test('a silent command shows no output and a project path is relative', () => {
  assert.equal(cleanOutput('(Bash completed with no output)'), '')
  assert.equal(shortPath('/a/b/c.ts', '/a/b'), 'c.ts')
  assert.equal(shortPath('/a/bc/d.ts', '/a/b'), '/a/bc/d.ts')
})

test('a preview never hides a single line', () => {
  assert.deepEqual(preview('1\n2\n3', 2), { text: '1\n2\n3', hidden: 0 })
  assert.deepEqual(preview('1\n2\n3\n4', 2), { text: '1\n2', hidden: 2 })
})

test('a diff keeps what is common', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc').map(piece => piece.sign + piece.text), [' a', '-b', '+x', ' c'])
  assert.deepEqual(diffLines('', 'n').map(piece => piece.sign + piece.text), ['+n'])
})
