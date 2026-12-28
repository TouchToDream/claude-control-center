import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startError } from './background.ts'

test('a start error is short and says what to do', () => {
  assert.match(startError('/work/repo', 'Workspace not trusted. Run `claude` once'), /Запусти claude в \/work\/repo/)
  assert.equal(startError('/work/repo', 'Command failed: claude --bg\nlong prompt\nboom'), 'boom')
})
