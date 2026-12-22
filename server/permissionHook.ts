import { chmodSync, copyFileSync, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Settings } from './types.ts'

const CONFIG_NAME = 'permission-hook.conf'
const EVENT = 'PermissionRequest'
const WAIT_SECONDS = 6 * 60 * 60
const COMMAND = `curl -K "\${CCC_HOME:-$HOME/.claude-control-center}/${CONFIG_NAME}" 2>/dev/null || true`

type HookEntry = { matcher?: string; hooks?: { command?: string }[] }
type ClaudeSettings = { hooks?: Record<string, HookEntry[]> }

export type HookResult = 'added' | 'updated' | 'present' | 'removed' | 'absent' | 'unreadable'

export function claudeSettingsPath(): string {
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json')
}

export function writeHookConfig(home: string, settings: Pick<Settings, 'port' | 'key'>): void {
  const path = join(home, CONFIG_NAME)
  const lines = [
    `url = "http://127.0.0.1:${settings.port}/api/mod/permission"`,
    `header = "x-ccc-key: ${settings.key}"`,
    'header = "content-type: application/json"',
    'data-binary = "@-"',
    'noproxy = "*"',
    'connect-timeout = 1',
    'silent',
    'fail',
  ]

  writeFileSync(path, `${lines.join('\n')}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
}

function isOurs(entry: HookEntry): boolean {
  return (entry.hooks ?? []).some(hook => hook.command?.includes(CONFIG_NAME) === true)
}

function readSettings(path: string): ClaudeSettings | null {
  if (!existsSync(path)) {
    return {}
  }

  try {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'))

    return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : null
  } catch {
    return null
  }
}

function save(path: string, settings: ClaudeSettings): void {
  const target = existsSync(path) ? realpathSync(path) : path
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600

  if (existsSync(target)) {
    copyFileSync(target, `${target}.ccc-backup`)
  }

  writeFileSync(`${target}.ccc`, `${JSON.stringify(settings, null, 2)}\n`, { mode })
  renameSync(`${target}.ccc`, target)
}

export function installHook(path = claudeSettingsPath()): HookResult {
  const settings = readSettings(path)

  if (settings === null) {
    return 'unreadable'
  }

  const entry = { hooks: [{ type: 'command', command: COMMAND, timeout: WAIT_SECONDS }] }
  const current = settings.hooks?.[EVENT] ?? []
  const own = current.find(isOurs)

  if (own !== undefined && JSON.stringify(own) === JSON.stringify(entry)) {
    return 'present'
  }

  const others = current.filter(candidate => !isOurs(candidate))

  save(path, { ...settings, hooks: { ...settings.hooks, [EVENT]: [...others, entry] } })

  return own === undefined ? 'added' : 'updated'
}

export function removeHook(path = claudeSettingsPath()): HookResult {
  const settings = readSettings(path)

  if (settings === null) {
    return 'unreadable'
  }

  const current = settings.hooks?.[EVENT] ?? []
  const others = current.filter(candidate => !isOurs(candidate))

  if (others.length === current.length) {
    return 'absent'
  }

  const { [EVENT]: _event, ...otherEvents } = settings.hooks ?? {}
  const hooks = others.length === 0 ? otherEvents : { ...otherEvents, [EVENT]: others }
  const { hooks: _hooks, ...rest } = settings

  save(path, Object.keys(hooks).length === 0 ? rest : { ...rest, hooks })

  return 'removed'
}
