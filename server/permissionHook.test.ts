import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installHook, removeHook, writeHookConfig } from './permissionHook.ts'

function settingsFile(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'ccc-hook-')), 'settings.json')

  writeFileSync(path, content)

  return path
}

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

test('adds one hook, keeps everything else and takes it back out', () => {
  const before = { theme: 'dark', hooks: { PermissionRequest: [{ hooks: [{ type: 'command', command: 'mine' }] }], Stop: [] } }
  const path = settingsFile(JSON.stringify(before))

  assert.equal(installHook(path), 'added')
  assert.equal(installHook(path), 'present')

  const { hooks, theme } = read(path)

  assert.equal(theme, 'dark')
  assert.equal(hooks.PermissionRequest.length, 2)
  assert.equal(hooks.PermissionRequest[0].hooks[0].command, 'mine')
  assert.match(hooks.PermissionRequest[1].hooks[0].command, /permission-hook\.conf/)
  assert.deepEqual(read(`${path}.ccc-backup`), before)

  assert.equal(removeHook(path), 'removed')
  assert.deepEqual(read(path), before)
  assert.equal(removeHook(path), 'absent')
})

test('leaves broken settings alone', () => {
  const path = settingsFile('{ broken')

  assert.equal(installHook(path), 'unreadable')
  assert.equal(readFileSync(path, 'utf8'), '{ broken')
})

test('the key stays in a private file', () => {
  const home = mkdtempSync(join(tmpdir(), 'ccc-home-'))

  writeHookConfig(home, { port: 1234, key: 'k'.repeat(8) })

  const path = join(home, 'permission-hook.conf')

  assert.match(readFileSync(path, 'utf8'), /127\.0\.0\.1:1234\/api\/mod\/permission/)
  assert.equal(statSync(path).mode & 0o777, 0o600)
})
