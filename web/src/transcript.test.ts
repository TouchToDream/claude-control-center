import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Row } from './model.ts'
import { buildTranscript, cleanOutput, diffLines, groupLabel, preview, shortPath } from './transcript.ts'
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

test('three calls in a row fold once Claude moves on, edits never do', () => {
  const calls = [call('a'), answer('a'), call('b', 'Read'), call('c'), answer('c', true)]

  assert.deepEqual(buildTranscript(calls, true).map(item => item.kind), ['tool', 'tool', 'tool'])

  const items = buildTranscript([...calls, call('d', 'Edit'), row('assistant')], true)

  assert.deepEqual(items.map(item => item.kind), ['group', 'tool', 'row'])
  assert.equal(groupLabel((items[0] as GroupItem).tools), '2 команди · читання: 1 · з помилкою: 1')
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
