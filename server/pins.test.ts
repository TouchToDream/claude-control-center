import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setPinned } from './pins.ts'

const ID = 'dbac892f-f1ab-42d5-b91c-7f2450f80051'

function folder(content?: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'ccc-pins-'))

  if (content !== undefined) {
    writeFileSync(join(directory, 'pins.json'), content)
  }

  return directory
}

const pins = (directory: string) => JSON.parse(readFileSync(join(directory, 'pins.json'), 'utf8')) as string[]

test('pins by short id once and keeps the pins of others', () => {
  const directory = folder('["aaaaaaaa"]')

  assert.equal(setPinned(ID, true, directory), true)
  assert.equal(setPinned(ID, true, directory), true)
  assert.deepEqual(pins(directory), ['aaaaaaaa', 'dbac892f'])
  assert.equal(setPinned(ID, false, directory), true)
  assert.deepEqual(pins(directory), ['aaaaaaaa'])
  assert.equal(existsSync(join(directory, 'pins.json.lock')), false)
})

test('starts a list when there is none and leaves an unknown format alone', () => {
  const empty = folder()
  const unknown = folder('{"v":2}')

  assert.equal(setPinned(ID, true, empty), true)
  assert.deepEqual(pins(empty), ['dbac892f'])
  assert.equal(setPinned(ID, true, unknown), false)
  assert.equal(readFileSync(join(unknown, 'pins.json'), 'utf8'), '{"v":2}')
})
