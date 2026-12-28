import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyTask, isLaunchable, newCard, restoreTask } from './newTask.ts'
import { findStarted, siblingsOf } from './taskGroups.ts'

const card = newCard({ project: '/work/api', name: 'Login', skills: [], task: 'fix' })

test('an unfinished step is restored as one that can be repeated', () => {
  const stored = { ...emptyTask(), text: 'fix login', phase: 'thinking', cards: [{ ...card, status: 'starting' }], opening: 'abcd1234' }
  const restored = restoreTask(JSON.stringify(stored))

  assert.deepEqual([restored.phase, restored.text, restored.cards[0]?.status, restored.opening], ['edit', 'fix login', 'ready', null])
  assert.equal(restoreTask('broken').phase, 'edit')
  assert.equal(restoreTask(null).text, '')
})

test('only a chosen card with a project and a task starts', () => {
  assert.equal(isLaunchable(card), true)
  assert.equal(isLaunchable({ ...card, status: 'failed' }), true)
  assert.equal(isLaunchable({ ...card, status: 'started' }), false)
  assert.equal(isLaunchable({ ...card, isChosen: false }), false)
  assert.equal(isLaunchable({ ...card, project: '' }), false)
  assert.equal(isLaunchable({ ...card, task: ' ' }), false)
})

test('sessions of one task find each other, also after a clear', () => {
  const sessions = [
    { id: 'aaaaaaaa-1', name: 'Api' },
    { id: 'bbbbbbbb-1', name: 'App' },
    { id: 'cccccccc-1', name: 'App', continuedFrom: 'bbbbbbbb-1' },
  ]
  const groups = [{ id: 't', at: 0, sessions: [{ id: 'aaaaaaaa', name: 'x' }, { id: 'bbbbbbbb', name: 'y' }, { id: 'dddddddd', name: 'z' }] }]

  assert.deepEqual(siblingsOf(groups, sessions, 'aaaaaaaa-1'), [{ id: 'cccccccc-1', name: 'App' }])
  assert.deepEqual(siblingsOf(groups, sessions, 'cccccccc-1'), [{ id: 'aaaaaaaa-1', name: 'Api' }])
  assert.deepEqual(siblingsOf(groups, sessions, 'other'), [])
  assert.equal(findStarted(sessions, 'eeeeeeee'), null)
})
